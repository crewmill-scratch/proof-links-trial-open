import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';

type Api = (path: string, method?: string, body?: string) => any;
const bot = 'github-actions[bot]';
const capture = '.github/workflows/capture.yml';
const publisher = '.github/workflows/capture-links.yml';

function id(value: unknown): number {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n <= 0 || String(n) !== String(value))
    throw new Error('Invalid ID');
  return n;
}

function sha(value: string) {
  if (!/^[a-f0-9]{40}$/.test(value)) throw new Error('Invalid revision');
  return value;
}

export function publish(api: Api, repo: string, repositoryId: number, input: string, writer: number, reviewer: string) {
  if (!reviewer || reviewer.toLowerCase() === bot || !/^[\w.-]+\/[\w.-]+$/.test(repo))
    throw new Error('Invalid publisher identity');
  const runId = id(input);
  const run = api('actions/runs/' + runId);
  if (run.id !== runId || run.repository.id !== repositoryId ||
    run.head_repository.id !== repositoryId || run.event !== 'workflow_dispatch' ||
    run.head_branch !== 'main' || run.path !== capture ||
    run.workflow_id !== id(api('actions/workflows/capture.yml').id) ||
    run.status !== 'completed' || !['success','failure'].includes(run.conclusion))
    throw new Error('Unexpected capture');
  const base = sha(run.head_sha);
  const attempt = id(run.run_attempt);
  const jobs = api('actions/runs/' + runId + '/attempts/' + attempt + '/jobs');
  if (jobs.total_count !== 3 || jobs.jobs.length !== 3 ||
    !jobs.jobs.some((job: any) => job.name === 'resolve' && job.conclusion === 'success'))
    throw new Error('Ambiguous jobs');
  const pair = jobs.jobs.filter((job: any) => job.name.startsWith('Inbox '));
  const match = /^Inbox ([1-9]\d*) ([a-f0-9]{40}) base$/.exec(pair.find((job: any) => job.name.endsWith(' base'))?.name);
  if (!match) throw new Error('Invalid comparison');
  const pr = id(match[1]);
  const head = sha(match[2]!);
  const results = ['base','head'].map(side => {
    const job = pair.find((item: any) => item.name === 'Inbox '+pr+' '+head+' '+side);
    if (!['success','failure'].includes(job?.conclusion)) throw new Error('Incomplete pair');
    return job.conclusion;
  });
  if (run.conclusion !== (results.includes('failure') ? 'failure' : 'success'))
    throw new Error('Conclusion mismatch');

  const pull = () => api('pulls/' + pr);
  const current = (p: any) => p.number === pr && p.state === 'open' && p.base.repo.id === repositoryId &&
    p.base.ref === 'main' && p.base.sha === base && p.head.sha === head;
  const issue = 'issues/' + pr;
  const comments = api(issue+'/comments?per_page=100');
  if (comments.length >= 100) throw new Error('Incomplete comment inventory');
  const records = [];
  for (const comment of comments) {
    if (comment.user.login !== bot || comment.user.type !== 'Bot' || comment.user.id !== 41898282 ||
        comment.issue_url !== 'https://api.github.com/repos/'+repo+'/'+issue) continue;
    const footer = /\nInbox receipt ([1-9]\d*)\. Capture ([1-9]\d*)\.$/.exec(comment.body);
    if (!footer) continue;
    const prior = id(footer[1]);
    const source = api('actions/runs/'+prior);
    if (source.repository.id !== repositoryId || source.path !== publisher || source.head_branch !== 'main' ||
        !['workflow_run','workflow_dispatch'].includes(source.event)) continue;
    const receipt = api('actions/runs/'+prior+'/jobs');
    if (receipt.jobs.some((job: any) => job.name === 'Inbox record '+pr+' '+id(comment.id)))
      records.push({comment, number:id(footer[2])});
  }
  if (records.length > 1) throw new Error('Ambiguous comment');
  const previous = records[0];
  if (previous && previous.number > id(run.run_number)) return;
  const inventory = api('actions/runs/'+runId+'/artifacts');
  const root = 'https://github.com/'+repo+'/actions/runs/'+runId;
  const artifacts = inventory.artifacts;
  const links = ['base','head'].map((side,index) => {
    const item = artifacts.find((a: any) => a.name === 'inbox-'+side+'-'+attempt);
    if (!item || item.expired !== false || !(Date.parse(item.expires_at)>Date.now()) ||
      item.workflow_run.id !== runId || item.workflow_run.repository_id !== repositoryId ||
      item.workflow_run.head_sha !== base || item.size_in_bytes <= 0 || item.size_in_bytes > 9*1024*1024) return;
    return '['+(index ? 'Head' : 'Base')+' output and image]('+root+'/artifacts/'+id(item.id)+')';
  });
  const complete = inventory.total_count === 2 && artifacts.length === 2 && links.every(Boolean) && artifacts[0].id !== artifacts[1].id;
  const footer = '\n\nInbox receipt '+id(writer)+'. Capture '+id(run.run_number)+'.';
  const stale = 'Inbox comparison is stale. Capture again.'+footer;
  const summary = [
    '### Inbox comparison',
    'Base `'+base+'` · Head `'+head+'`',
    '[Capture attempt '+attempt+']('+root+'/attempts/'+attempt+')',
    'Base '+results[0]+' · Head '+results[1],
    complete ? links.join(' · ') : 'Evidence missing, expired or invalid.',
    'Synthetic browser results. A page can imitate the expected screen.',
  ].join('\n\n')+footer;
  const p = pull();
  if (!current(p)) return;
  const updated = previous ? api('issues/comments/'+id(previous.comment.id),'PATCH',summary) :
    api(issue+'/comments','POST',summary);
  const commentId = id(updated.id);
  if (!current(pull())) api('issues/comments/'+commentId,'PATCH',stale);
  return 'Inbox record '+pr+' '+commentId;
}

if (import.meta.main) {
  const env = process.env;
  const repo = env.GITHUB_REPOSITORY!;
  const api: Api = (path, method='GET', body) => JSON.parse(execFileSync('gh',
    ['api','repos/'+repo+'/'+path,'--method',method,...(body ? ['--input','-'] : [])],
    { input: body ? JSON.stringify({body}) : undefined, encoding:'utf8',stdio:['pipe','pipe','ignore'] }));
  const record = publish(api, repo, id(env.GITHUB_REPOSITORY_ID), env.CAPTURE_ID!, id(env.GITHUB_RUN_ID), env.REVIEWER!);
  if (record) appendFileSync(env.GITHUB_OUTPUT!, 'record='+record+'\n');
}

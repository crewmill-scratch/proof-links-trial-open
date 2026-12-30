FROM python:3.12-slim
RUN pip install --no-cache-dir pillow
COPY scripts/ci/sample.py /sample.py
ENTRYPOINT ["python","/sample.py"]

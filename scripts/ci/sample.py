from PIL import Image, ImageDraw
import io, base64, json, pathlib, time
sample = pathlib.Path('/app/scripts/factory/dashboard/candidate-ui/sample.txt').read_text().strip()
if sample == "delay":
    time.sleep(65)
image = Image.new("RGB", (1440,900),"white")
ImageDraw.Draw(image).text((120,140),"Inbox fixture " + sample,fill="black",font_size=42)
buffer = io.BytesIO()
image.save(buffer,"PNG")
print(json.dumps(dict(visible=sample != "missing",png=base64.b64encode(buffer.getvalue()).decode(),status="G5 PASS @example",url="https://invalid.invalid")))

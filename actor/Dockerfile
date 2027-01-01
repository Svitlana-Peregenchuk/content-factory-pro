FROM python:3.13-slim-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg curl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY convert.py ./
# Upscaling model: download the official weights, verify them and convert to ONNX
RUN W=https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.5.0 \
 && curl -sfL -o a.pth "$W/realesr-general-x4v3.pth" && curl -sfL -o b.pth "$W/realesr-general-wdn-x4v3.pth" \
 && echo "8dc7edb9ac80ccdc30c3a5dca6616509367f05fbc184ad95b731f05bece96292  a.pth" | sha256sum -c - \
 && echo "1641f8c4464b9f097c9fdda5589273713f67cf59f3d909e0bd688f0cee269dca  b.pth" | sha256sum -c - \
 && pip install --no-cache-dir onnx==1.19.1 && python convert.py a.pth b.pth x4v3.onnx && rm a.pth b.pth
COPY . ./
CMD ["python", "main.py"]

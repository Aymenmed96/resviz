# Tiny zero-dependency image (~45 MB) for Hugging Face Spaces, Render, Fly.io, Koyeb, Railway
FROM python:3.12-slim

WORKDIR /app
COPY . /app

# Hugging Face Spaces expects port 7860 by default; Render/Railway override PORT automatically
ENV PORT=7860
EXPOSE 7860

CMD ["python", "app.py"]

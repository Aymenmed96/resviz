# Zero-dependency image (~45 MB) configured for Hugging Face Spaces (non-root UID 1000, port 7860)
# Also works on Render, Fly.io, Koyeb, and Railway (PORT env var overrides 7860 automatically).
FROM python:3.12-slim

RUN useradd -m -u 1000 user
USER user
WORKDIR /home/user/app

COPY --chown=user:user . /home/user/app

ENV PORT=7860
EXPOSE 7860

CMD ["python", "app.py"]

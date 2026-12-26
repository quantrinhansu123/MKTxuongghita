FROM python:3.12-slim
WORKDIR /app
RUN pip install --no-cache-dir flask requests python-dotenv waitress TikTokLive
COPY app.py ./
USER nobody
EXPOSE 8093
CMD ["python", "app.py"]

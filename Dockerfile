FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt && mkdir data && chown nobody data
COPY app.py ./
COPY core/ core/
COPY views/ views/
COPY browser-extension/ browser-extension/
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
USER nobody
EXPOSE 5000
CMD ["python","app.py"]

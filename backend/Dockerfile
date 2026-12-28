FROM python:3.13-alpine@sha256:2dafa4c95926379dcc636436837cce19e084c7c42cf65f141e011529febca06e AS packages
COPY backend/requirements.txt .
RUN python -m venv /venv && /venv/bin/pip install --no-cache-dir --require-hashes --no-deps -r requirements.txt \
    && /venv/bin/pip uninstall -y pip
# Open fonts for PDF reports, from a fixed version and checked by their hash.
COPY tools/get_fonts.py .
RUN /venv/bin/python get_fonts.py /fonts

FROM python:3.13-alpine@sha256:2dafa4c95926379dcc636436837cce19e084c7c42cf65f141e011529febca06e
# The base image is fixed. The upgrade adds the security fixes that came out after it.
RUN apk upgrade --no-cache && adduser -D -H -u 10001 -s /sbin/nologin app && pip uninstall -y pip
ENV PATH=/venv/bin:$PATH PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
WORKDIR /srv
COPY --from=packages /venv /venv
COPY --from=packages /fonts /fonts
COPY backend/alembic.ini ./
COPY backend/alembic ./alembic
COPY backend/app ./app
# Create the folders first, because --chmod below would also apply to a new folder.
RUN install -d -o 10001 -m 700 /data && install -d -m 755 /tokenizers
# The judges' public tokenizers, only to count tokens. Fixed versions, checked by their hash.
ADD --checksum=sha256:0614fe83cadab421296e664e1f48f4261fa8fef6e03e63bb75c20f38e37d07d3 --chmod=444 \
    https://huggingface.co/openai/gpt-oss-120b/resolve/b5c939de8f754692c1647ca79fbf85e8c1e70f8a/tokenizer.json /tokenizers/judge_a.json
ADD --checksum=sha256:aeb13307a71acd8fe81861d94ad54ab689df773318809eed3cbe794b4492dae4 --chmod=444 \
    https://huggingface.co/Qwen/Qwen3-235B-A22B-Instruct-2507/resolve/ac9c66cc9b46af7306746a9250f23d47083d689e/tokenizer.json /tokenizers/judge_b.json
USER 10001
EXPOSE 8000
CMD ["uvicorn", "app.main:create_app", "--factory", "--host", "0.0.0.0", "--port", "8000", "--no-access-log", "--no-server-header", "--no-proxy-headers", "--limit-concurrency", "200", "--timeout-keep-alive", "10"]

FROM public.ecr.aws/lambda/python:3.12
ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1
COPY requirements.txt ${LAMBDA_TASK_ROOT}/
RUN python -m pip install --no-cache-dir --only-binary=:all: --target "${LAMBDA_TASK_ROOT}" -r "${LAMBDA_TASK_ROOT}/requirements.txt" \
    && PYTHONPATH="${LAMBDA_TASK_ROOT}" python -c 'import boto3, botocore, dateutil, ortools; print(boto3.__version__, botocore.__version__, dateutil.__version__, ortools.__version__)'
COPY engine.py handler.py optimizer.py contracts.py validator.py store.py api_handler.py job_worker.py ${LAMBDA_TASK_ROOT}/
CMD ["handler.lambda_handler"]

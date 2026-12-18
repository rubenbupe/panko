#!/bin/sh
# Creates the development bucket in SeaweedFS once the master is ready.
i=0
while [ "$i" -lt 60 ]; do
  if echo "s3.bucket.create -name panko-uploads" | weed shell -master=s3:9333 >/tmp/out 2>&1 && ! grep -qi "error" /tmp/out; then
    echo "bucket panko-uploads ready"
    exit 0
  fi
  if grep -qi "already exist" /tmp/out; then
    echo "bucket panko-uploads already existed"
    exit 0
  fi
  i=$((i + 1))
  sleep 1
done
cat /tmp/out
exit 1

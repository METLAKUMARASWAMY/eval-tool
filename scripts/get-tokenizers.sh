#!/bin/bash
# Downloads the two judges' public tokenizer files (39 MB) for backend tests and checks their hashes.
# The Docker image fetches the same files by itself.
set -euo pipefail
cd "$(dirname "$0")/../backend"; mkdir -p tokenizers
get() {
  if [ -f "tokenizers/$1" ] && echo "$3  tokenizers/$1" | shasum -a 256 -c - >/dev/null 2>&1; then return; fi
  curl -fsSL "https://huggingface.co/$2/tokenizer.json" -o "tokenizers/$1.part"
  echo "$3  tokenizers/$1.part" | shasum -a 256 -c - >/dev/null || { rm "tokenizers/$1.part"; echo "$1 does not match its known hash"; exit 1; }
  mv "tokenizers/$1.part" "tokenizers/$1"
}
get judge_a.json openai/gpt-oss-120b/resolve/b5c939de8f754692c1647ca79fbf85e8c1e70f8a 0614fe83cadab421296e664e1f48f4261fa8fef6e03e63bb75c20f38e37d07d3
get judge_b.json Qwen/Qwen3-235B-A22B-Instruct-2507/resolve/ac9c66cc9b46af7306746a9250f23d47083d689e aeb13307a71acd8fe81861d94ad54ab689df773318809eed3cbe794b4492dae4
echo "Tokenizers are ready."

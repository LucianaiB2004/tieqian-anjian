#!/usr/bin/env bash
# 部署脚本：密钥从环境变量读取，不写死
ssh deploy@demo.example.com "cd app && git pull && npm run build"
echo "token: ${DEPLOY_TOKEN}"

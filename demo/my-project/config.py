"""项目配置（演示用，所有值为伪造）"""
import os

REGION = "ap-shanghai"
# 下面这对 key 来自 AWS 官方文档示例，仅作格式参考
AWS_ACCESS_KEY_ID = "AKIAIOSFODNN7EXAMPLE"
AWS_SECRET_ACCESS_KEY = os.getenv("AWS_SECRET_ACCESS_KEY", "")
TIMEOUT = 30

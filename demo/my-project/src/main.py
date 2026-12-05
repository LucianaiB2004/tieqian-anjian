from openai import OpenAI
import config

# 官方 quickstart 写法
client = OpenAI(api_key="your-api-key")

def ask(q: str) -> str:
    return client.chat.completions.create(model="demo", messages=[{"role": "user", "content": q}]).choices[0].message.content

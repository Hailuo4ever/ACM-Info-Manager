import asyncio
from fastapi import FastAPI, Request, HTTPException
from recognition import recognize

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
worker = asyncio.Lock()

@app.get('/health')
def health():
    return {'ok':True}

@app.post('/recognize')
async def process(request: Request, preview: bool = False):
    content=await request.body()
    if not 0<len(content)<=20*1024*1024:
        raise HTTPException(400,'无效文件大小')
    async with worker:
        try:
            return await asyncio.to_thread(recognize, content, preview=preview)
        except Exception as e:
            raise HTTPException(422, '文件解析失败，请人工核对') from e

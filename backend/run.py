import os
import uvicorn
from app.config import HOST, PORT
from app.main import app

if __name__ == "__main__":
    access_log = os.getenv("SONORA_ACCESS_LOG", "0") == "1"
    print(f"Starting Sonora API server at http://{HOST}:{PORT}", flush=True)
    uvicorn.run(
        app,
        host=HOST,
        port=PORT,
        reload=False,
        access_log=access_log,
        use_colors=False,
        log_level="info",
    )

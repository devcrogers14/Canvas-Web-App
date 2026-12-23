"""Generate a self-running browser test with demo data. Open the printed HTML locally."""
import asyncio
import json
import tempfile
from pathlib import Path
from unittest.mock import patch

import httpx
import web_app as web


async def build():
    root = Path(tempfile.mkdtemp(prefix="grove-"))
    client = web.CanvasClient(api_key="")
    try:
        with patch.multiple(web, SETTINGS_FILE=root/"settings.json", EXTERNAL_FILE=root/"external.json",
                            load_syllabi=lambda: {}, get_ai_config=lambda: {}):
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=web.create_web_app(client)),
                                         base_url="http://localhost") as api:
                data = (await api.get("/api/bootstrap?demo=1")).json()
    finally:
        client._http.close()
    data["external"]["items"] = [{"title":"Starlight award","category":"Scholarship","id":"demo1"}]
    sync = web._parse_sheet_csv("Title,Deadline,Status\nZulu,1/6/2027,Saved\nBravo,2/2/2027,Applied\nAlpha,,Applied","Internship")
    sync += web._parse_sheet_csv("Scholarship,Deadline,Status\nCharlie,1/1/2027,Wishlist","Scholarship")
    data["external"]["items"].extend(web._enrich_external_item(x,web.datetime.date.today()) for x in sync)
    data["syllabi"] = {"123":{"course_name":"Robotics","schedule":{"location":"Perlstein"}}}
    page = (web.WEB_DIR/"index.html").read_text(encoding="utf-8")
    mock = """<script>
    const simulated = PAYLOAD;
    const memory = {getItem(k){return this[k] ?? null}, setItem(k,v){this[k]=String(v)},removeItem(k){delete this[k]}};
    Object.defineProperty(window,"localStorage",{value:memory});
    window.fetch=async url=>{
      const path=String(url);
      if(path.includes("/snapshot")) return Response.json(null);
      if(path.includes("/status")) return Response.json({connected:false,reason:"missing"});
      if(path.includes("/calendar")) return Response.json(simulated.calendar);
      if(path.includes("/bootstrap")) return Response.json(simulated);
      throw new Error("Unexpected request " + path);
    };
    window.failures=[];
    window.onerror=msg=>failures.push(msg);
    window.onunhandledrejection=e=>failures.push(String(e.reason));
    </script>""".replace("PAYLOAD",json.dumps(data).replace("</","<\\/"))
    page=page.replace("</head>",mock+"</head>").replace("/static/",web.WEB_DIR.as_uri()+"/")
    js=(web.WEB_DIR/"app.js").read_text(encoding="utf-8").replace("window.location.origin", '"http://localhost"')
    (root/"app.js").write_text(js, encoding="utf-8")
    page=page.replace(web.WEB_DIR.as_uri()+"/app.js","app.js")
    tests=Path(__file__).with_name("browserChecks.js").read_text(encoding="utf-8")
    (root/"test.html").write_text(page.replace("</body>","<script>"+tests+"</script></body>"),encoding="utf-8")
    (root/"mobile.html").write_text('<iframe src="test.html" width="390" height="844"></iframe>',encoding="utf-8")
    print(root/"test.html")


if __name__=="__main__":
    asyncio.run(build())

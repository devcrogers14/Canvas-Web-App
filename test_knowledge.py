import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import httpx
import web_app as web


class KnowledgeTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.addCleanup(patch.stopall)
        patch.object(web, "DATA_DIR", self.root).start()
        self.canvas = web.CanvasClient(api_key="")
        self.addCleanup(self.canvas._http.close)
        self.app = web.create_web_app(self.canvas)
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=self.app),
                                       base_url="http://127.0.0.1:8000")
        self.addAsyncCleanup(self.client.aclose)
        self.path = "/api/knowledge"

    async def test_lifecycle_and_persistence(self):
        payload = {"title":"Java loops", "body":"# Notes\nwhile loops", "tags":["CS"],
                   "course":{"id":"123","title":"Programming"},
                   "assignment":{"id":"abc","title":"Practice"}, "pinned":True}
        result = await self.client.post(self.path, json=payload)
        self.assertEqual(result.status_code, 201)
        note = result.json()["note"]
        self.assertEqual(note["revision"], 1)
        self.assertEqual(note["assignment"]["title"], "Practice")
        self.assertTrue((self.root / "knowledge.sqlite3").exists())
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=web.create_web_app(self.canvas)),
                                     base_url="http://127.0.0.1:8000") as fresh:
            self.assertEqual((await fresh.get(self.path)).json()["notes"], [note])
        path = self.path + "/" + note["id"]
        change = {**payload, "title":"Updated", "revision":1}
        updated = await self.client.put(path, json=change)
        self.assertEqual(updated.status_code, 200)
        self.assertEqual(updated.json()["note"]["revision"], 2)
        self.assertEqual((await self.client.put(path, json=change)).status_code, 409)
        self.assertEqual((await self.client.request("DELETE", path, json={"revision":1})).status_code, 409)
        self.assertEqual((await self.client.request("DELETE", path, json={"revision":2})).status_code, 200)
        self.assertEqual((await self.client.get(self.path)).json()["notes"], [])

    async def test_validation_and_local_access(self):
        for payload in ([], {"title":""}, {"title":"x","pinned":"yes"},
                        {"title":"x","assignment":{"id":"a","title":"b"}}):
            self.assertEqual((await self.client.post(self.path,json=payload)).status_code, 400)
        self.assertEqual((await self.client.post(self.path,json={"title":"x"},
                          headers={"origin":"https://other.test"})).status_code, 403)
        self.assertEqual((await self.client.get(self.path,headers={"host":"other.test"})).status_code,403)
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=self.app, client=("192.0.2.10",5000)),
                                     base_url="http://127.0.0.1:8000") as remote:
            self.assertEqual((await remote.get(self.path)).status_code,403)
        self.assertEqual((await self.client.get(self.path)).json()["notes"],[])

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

    async def test_page_hierarchy(self):
        async def create(title, parent=None):
            result = await self.client.post(self.path, json={"title":title,"parent_id":parent})
            self.assertEqual(result.status_code,201)
            return result.json()["note"]
        root = await create("School")
        child = await create("Programming", root["id"])
        leaf = await create("Loops", child["id"])
        self.assertEqual(leaf["parent_id"],child["id"])
        invalid = await self.client.put(self.path+"/"+root["id"],
            json={**root,"parent_id":leaf["id"]})
        self.assertEqual(invalid.status_code,400)
        invalid = await self.client.put(self.path+"/"+root["id"], json={**root,"parent_id":root["id"]})
        self.assertEqual(invalid.status_code,400)
        invalid = await self.client.post(self.path,json={"title":"Orphan","parent_id":"missing"})
        self.assertEqual(invalid.status_code,400)
        blocked = await self.client.request("DELETE",self.path+"/"+root["id"],json={"revision":1})
        self.assertEqual(blocked.status_code,409)
        moved = await self.client.put(self.path+"/"+child["id"],json={**child,"parent_id":None})
        self.assertEqual(moved.status_code,200)
        self.assertIsNone(moved.json()["note"]["parent_id"])
        self.assertEqual((await self.client.request("DELETE",self.path+"/"+root["id"],json={"revision":1})).status_code,200)

    async def test_migrates_existing_notebook(self):
        import sqlite3
        with sqlite3.connect(self.root/"knowledge.sqlite3") as db:
            db.execute("""CREATE TABLE notes (id TEXT PRIMARY KEY,title TEXT NOT NULL,body TEXT NOT NULL,
                tags TEXT NOT NULL,course TEXT NOT NULL,assignment TEXT NOT NULL,pinned INTEGER NOT NULL,
                created_at TEXT NOT NULL,updated_at TEXT NOT NULL,revision INTEGER NOT NULL)""")
            db.execute("INSERT INTO notes VALUES (?,?,?,?,?,?,?,?,?,?)",
                ("old","Legacy page","Keep this","[]","null","null",0,"2026-01-01","2026-01-01",1))
        result = await self.client.get(self.path)
        self.assertEqual(result.status_code,200)
        note = result.json()["notes"][0]
        self.assertEqual(note["body"],"Keep this")
        self.assertIsNone(note["parent_id"])

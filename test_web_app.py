import unittest
import json
import storage
import datetime
import tempfile
from pathlib import Path
from unittest.mock import patch
import httpx
import web_app as web


class DashboardTests(unittest.IsolatedAsyncioTestCase):
    def test_scholarship_fields_and_row_number(self):
        rows = web._parse_sheet_csv(
            "Scholarship,Award,Official link,Priority rank,Deadline\n"
            ",,,,\n"
            'Study Fund,$500,https://example.org,3,"Mar 1, 2027"\n', "Scholarship")
        self.assertEqual(len(rows), 1)
        item = web._enrich_external_item(rows[0], datetime.date(2026,12,22))
        self.assertEqual(item["id"], "scholar:1")
        self.assertEqual(item["title"], "Study Fund")
        self.assertEqual(item["url"], "https://example.org")
        self.assertEqual(item["deadline_iso"], "2027-03-01")
        self.assertEqual(item["priority"], "3")
        self.assertIn("$500", item["notes"])

    async def asyncSetUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        config = patch.multiple(web, DATA_DIR=root, EXTERNAL_FILE=root/'external.json',
                                SETTINGS_FILE=root/'settings.json', load_syllabi=lambda: {},
                                get_ai_config=lambda: {})
        config.start()
        self.addCleanup(config.stop)
        canvas = web.CanvasClient(api_key="")
        self.canvas = canvas
        self.addCleanup(canvas._http.close)
        app = web.create_web_app(canvas)
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=app),
                                        base_url='http://127.0.0.1:8000')
        self.addAsyncCleanup(self.client.aclose)

    async def test_site(self):
        for path in ['/', '/static/app.js', '/static/study.js', '/static/milo.svg', '/static/styles.css', '/static/monkey-loading.gif']:
            self.assertEqual((await self.client.get(path)).status_code, 200, path)
        self.assertEqual((await self.client.get('/mcp')).status_code, 404)

    async def test_demo(self):
        for view in ['overview','courses','assignments','modules','calendar','grades','bootstrap']:
            response = await self.client.get('/api/'+view+'?demo=1')
            self.assertEqual(response.status_code, 200, view)
            self.assertTrue(response.json())
        data = response.json()['assignments']
        self.assertEqual(data['count'], len(data['items']))
        self.assertGreater(data['count'], 0)

    async def test_deadlines(self):
        path = '/api/external-deadlines'
        self.assertEqual((await self.client.post(path,json=[])).status_code, 400)
        result = await self.client.post(path,json={'title':'Example'})
        self.assertEqual(result.status_code, 201)
        item = path + '/' + result.json()['item']['id']
        self.assertEqual((await self.client.patch(item,json={'status':'Applied'})).status_code,200)
        self.assertEqual((await self.client.get(path)).json()['items'][0]['status'],'Applied')
        self.assertEqual((await self.client.delete(item)).status_code,200)
        self.assertFalse((await self.client.get(path)).json()['items'])

    async def test_settings_are_atomic(self):
        original = self.canvas.base_url
        response = await self.client.post('/api/settings', json={
            'canvas_url': 'https://another.example.com',
            'sheet_csv_url': 'https://example.org/test.csv',
        })
        self.assertEqual(response.status_code, 400)
        self.assertEqual(self.canvas.base_url, original)
        self.assertFalse(web.SETTINGS_FILE.exists())

    async def test_bad_timezone_before_network(self):
        with patch.object(self.canvas, 'verify_token') as verify:
            response = await self.client.post('/api/token', json={
                'timezone': 'Invalid/Zone', 'token': 'test',
            })
            verify.assert_not_called()
            self.assertEqual(response.status_code, 400)

    async def test_assignment_filters(self):
        url = '/api/assignments?demo=1'
        items = (await self.client.get(url)).json()['items']
        course = items[0]['course_id']
        result = await self.client.get(f'{url}&course_id={course}&hide_submitted=true')
        expected = [i for i in items if i['course_id']==course and not i.get('completed')]
        self.assertEqual(result.json()['items'], expected)

    async def test_snapshot_separation(self):
        self.assertIsNone((await self.client.get('/api/snapshot')).json())
        self.canvas.api_key = "dummy-user-A"
        payload = (await self.client.get('/api/bootstrap?demo=1')).json()
        self.assertFalse((web.DATA_DIR/'cache').exists())
        with patch.object(self.canvas, "get_bootstrap", return_value=payload):
            result = await self.client.get("/api/bootstrap")
            self.assertEqual(result.status_code, 200)
        saved = (await self.client.get("/api/snapshot")).json()
        self.assertEqual(saved["grades"], payload["grades"])
        self.assertNotIn("dummy-user-A", json.dumps(saved))
        self.assertNotIn("ai", saved)
        self.canvas.api_key = "dummy-user-B"
        self.assertIsNone((await self.client.get("/api/snapshot")).json())

    def test_backups(self):
        path = web.DATA_DIR / "syllabi.json"
        for i in range(15):
            storage.write_json(path, {"version": i})
        backups = sorted((web.DATA_DIR/"backups"/"syllabi").glob("*.json"))
        self.assertEqual(len(backups), 10)
        self.assertEqual(json.loads(backups[-1].read_text())["version"], 13)
        self.assertEqual(json.loads(path.read_text())["version"], 14)
        path.write_text("broken")
        with self.assertRaises(ValueError):
            storage.write_json(path, {})
        self.assertEqual(path.read_text(), "broken")

    async def test_offline_sheet_fallback(self):
        url = "https://example.org/tracker.csv"
        def fake(request):
            return httpx.Response(200, text="Title,Deadline\nDemo Award,12/31/2026")
        async with httpx.AsyncClient(transport=httpx.MockTransport(fake)) as client:
            rows, warning = await web._fetch_sheet(client, url, "Scholarship", "Awards")
            self.assertIsNone(warning)
            self.assertTrue(rows)
        def offline(request):
            raise httpx.ConnectError("offline")
        async with httpx.AsyncClient(transport=httpx.MockTransport(offline)) as client:
            saved, warning = await web._fetch_sheet(client, url, "Scholarship", "Awards")
            self.assertEqual(saved, rows)
            self.assertIn("saved rows", warning)
            other, _ = await web._fetch_sheet(client, url+"2", "Scholarship", "Awards")
            self.assertEqual(other, [])

    def test_meeting_times(self):
        from syllabus_parser import _heuristic_analyze
        for line,days,begin,end in [
            ("M T F 930-1204",["Mon","Tue","Fri"],"9:30 AM","12:04 PM"),
            ("TR 1:50-3:05pm",["Tue","Thu"],"1:50 PM","3:05 PM"),
            ("Monday Wednesday 09:30 - 10:45",["Mon","Wed"],"9:30 AM","10:45 AM")]:
            m=_heuristic_analyze("Office hours Mon 9:00-10:00 AM"+chr(10)+line)["schedule"]
            self.assertEqual((m["days"],m["start_time"],m["end_time"]),(days,begin,end))

    def test_strict_attendance(self):
        from syllabus_parser import _heuristic_analyze
        entry=_heuristic_analyze("Attendance is mandatory. Lectures are recorded.")
        web._merge_entry_weights(entry,[{"category":"Attendance","weight_pct":5}])
        self.assertEqual(entry["attendance"]["verdict"],"must_go")

    def test_unweighted(self):
        with patch.object(self.canvas,"_get_json",return_value=({"apply_assignment_group_weights":False,"syllabus_body":"<p>MWF 930-1204</p>"},{})), patch.object(self.canvas,"_get_paginated",return_value=[{"name":"Tests","group_weight":50}]):
            info=self.canvas.get_course_syllabus_and_groups(42)
            self.assertFalse(info["canvas_weights"])
            self.assertIn("MWF",info["syllabus_text"])

    def test_dates(self):
        for value in ['Dec 23, 2026','December 23, 2026','12/23/26','2026-12-23T12:00:00Z']:
            self.assertEqual(web._parse_flexible_date(value),datetime.date(2026,12,23))

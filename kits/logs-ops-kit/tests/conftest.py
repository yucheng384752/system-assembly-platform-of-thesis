"""Load the real httpx before any test module runs.

test_log_client.py installs a stand-in httpx only when none is loaded yet. The log file tests drive the routes through
FastAPI's TestClient, which needs the real one; loading it here keeps both test files working in one process.
"""
import httpx  # noqa: F401

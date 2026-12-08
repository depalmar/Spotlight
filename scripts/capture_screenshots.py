#!/usr/bin/env python3
"""Capture README screenshots. Run with: streamlit run app.py (in another terminal), then: python scripts/capture_screenshots.py"""
import time
from pathlib import Path

try:
    from playwright.sync_api import sync_playwright
except ImportError:
    print("Install playwright: pip install playwright && playwright install chromium")
    raise

BASE_URL = "http://localhost:8501"
OUT_DIR = Path(__file__).resolve().parent.parent / "docs" / "screenshots"
OUT_DIR.mkdir(parents=True, exist_ok=True)

def main():
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        page = browser.new_page(viewport={"width": 1200, "height": 800})
        try:
            page.goto(BASE_URL, wait_until="networkidle", timeout=15000)
        except Exception as e:
            print(f"Could not reach {BASE_URL}. Start the app first: streamlit run app.py")
            raise SystemExit(1) from e

        time.sleep(2)
        page.screenshot(path=OUT_DIR / "dashboard.png")
        print("Saved docs/screenshots/dashboard.png")

        # Try to open first job if there is one (click first job-row button)
        try:
            page.click('button[key^="job_"]', timeout=3000)
            time.sleep(1.5)
            page.screenshot(path=OUT_DIR / "job-detail.png")
            print("Saved docs/screenshots/job-detail.png")
            page.go_back()
            time.sleep(1)
        except Exception:
            page.screenshot(path=OUT_DIR / "job-detail.png")
            print("Saved docs/screenshots/job-detail.png (dashboard fallback)")

        # Go to Chat — label is "💬  Chat"; match by text (key not in DOM)
        try:
            page.get_by_role("button", name="Chat").click(timeout=5000)
            time.sleep(2)
        except Exception:
            try:
                page.locator("button:has-text('Chat')").first.click(timeout=5000)
                time.sleep(2)
            except Exception:
                try:
                    # Streamlit: label can be in child; click button containing Chat
                    page.locator("button").filter(has_text="Chat").first.click(timeout=5000)
                    time.sleep(2)
                except Exception:
                    pass
        page.screenshot(path=OUT_DIR / "chat.png")
        print("Saved docs/screenshots/chat.png")

        browser.close()
    print("Done. Add and commit docs/screenshots/*.png")

if __name__ == "__main__":
    main()

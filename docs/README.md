# Portfolio (davidlybeck.com)

FastAPI + Jinja + hand-written JS and CSS. No build step. See `AGENTS.md` for the working rules,
`CONTEXT.md` for the words we use, and `docs/adr/` for why it is built this way.

## Run it

```
pip install -r requirements.txt
python main.py            # http://localhost:8080
```

or with Docker:

```
docker build -t portfolio .
docker run -p 8080:8080 portfolio
```

## Test it

```
pip install -r requirements-dev.txt
playwright install chromium
pytest                       # everything, 6 parallel workers (about 1.5 minutes)
pytest -m "not browser" -n0  # quick: no browser, a few seconds
```

Browser tests share one Chromium per worker and get a fresh context each.

## Where things are

- `core/portfolio.py`: the public routes, and which notebook page each opens
- `core/notebook.py`: the pages, their order on a phone and on desktop
- `templates/notebook/`: the page and the words on every notebook page
- `static/js/notebook/`: the book (page turns), the wheel and the cover
- `static/css/notebook/` and `static/dlybeck/`: styles and the dlybeck design system files
- `core/discovery.py`: search, social and AI-readable information (`/llms.txt` is built from the notebook's own words)
- `core/delivery.py`: compression and caching rules for static files
- `scripts/build_notebook_images.py`: makes the phone-sized pictures in `static/img` from the originals in `static/images`
- `scripts/build_social_image.py`: makes the link-preview picture from the running site

Pushing to `main` deploys the live site (Cloud Build to Cloud Run).

A page is a small web app kept in the notebook as one item: its HTML, CSS and JavaScript files, shown in Penmoss in a sealed-off frame.
- Start from index.html. page.json is optional: {"entry": "index.html", "width": "desktop", "permissions": ["bases", "notes", "tags"], "network": ["api.example.com"]}. Leave out what the page doesn't need; "width": "desktop" draws it 1280 px wide and scales it on a phone.
- Keep everything the page loads in its own files: copy a library into the page (lib/chart.js) rather than loading it from a CDN. Name files by relative paths (app.js, css/style.css), never absolute ones.
- A page reaches only the hosts page.json's network names, and only once the person allows it; it can't load anything else from the internet.
- window.penmoss gives a page the notebook's data it asked for (penmoss.bases.query, penmoss.notes.search, penmoss.tags.list, once allowed) and penmoss.storage for its own data.
- Change one file at a time with edit_page_file, then run check_page: it lists files the page names but doesn't have, and hosts it loads that page.json doesn't ask for.

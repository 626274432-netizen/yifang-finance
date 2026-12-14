"""Sync shared intake components and make a self-contained trial HTML with no network dependencies."""
from pathlib import Path
import sys

root=Path(__file__).resolve().parents[1]
docs=root/'docs'
assets=root/'outputs'/'staff-collab'/'assets'
for source in ('manual.js','manual.css'):
    (docs/source).write_bytes((assets/source).read_bytes())
page=(docs/'index.html').read_text()
for file in ('manual.css','trial.css','manual.js','contract-trial.js','trial.js'):
    code=(docs/file).read_text()
    css=file.endswith('.css')
    tag='<link rel="stylesheet" href="./'+file+'">' if css else '<script src="./'+file+'"></script>'
    assert page.count(tag)==1
    assert '</script>' not in code
    page=page.replace(tag,('<style>'+code+'</style>') if css else ('<script>'+code+'</script>'))
page=page.replace("style-src 'self'","style-src").replace("script-src 'self'","script-src")
if len(sys.argv)>1:
    target=Path(sys.argv[1])
    target.parent.mkdir(parents=True,exist_ok=True)
    target.write_text(page)

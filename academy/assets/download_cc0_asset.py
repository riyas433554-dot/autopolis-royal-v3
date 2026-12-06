"""Download verified asset files only after operator supplies the exact CC0 asset URL.
This helper records provenance; it does not scrape asset pages or assert licence status."""
import argparse, hashlib, json, urllib.request
from pathlib import Path
def main():
 p=argparse.ArgumentParser()
 p.add_argument("--url",required=True); p.add_argument("--asset-id",required=True)
 p.add_argument("--source",choices=["polyhaven","ambientcg"],required=True)
 p.add_argument("--licence-evidence-url",required=True); p.add_argument("--out",required=True)
 a=p.parse_args()
 if not a.url.startswith("https://") or not a.licence_evidence_url.startswith("https://"):
  raise SystemExit("HTTPS URLs required")
 out=Path(a.out); out.parent.mkdir(parents=True,exist_ok=True)
 req=urllib.request.Request(a.url,headers={"User-Agent":"Autopolis-Academy-CC0-Asset-Importer/1.0"})
 with urllib.request.urlopen(req,timeout=90) as r: data=r.read()
 if not data: raise SystemExit("Empty asset download")
 out.write_bytes(data)
 manifest={"asset_id":a.asset_id,"source":a.source,"source_url":a.url,"licence_evidence_url":a.licence_evidence_url,"licence":"CC0 (must be verified against evidence URL by reviewer)","sha256":hashlib.sha256(data).hexdigest(),"bytes":len(data),"path":str(out)}
 out.with_suffix(out.suffix+".provenance.json").write_text(json.dumps(manifest,indent=2)+"\n")
 print(json.dumps(manifest,indent=2))
if __name__=="__main__": main()

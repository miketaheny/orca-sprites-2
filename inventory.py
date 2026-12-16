"""Owner-side local preparation. No login, network, key loading or registration."""
import json
import os
import re
import runpy
import sys
from pathlib import Path

here = Path(__file__).resolve().parent
rt = runpy.run_path(str(here / "moonpool.py"))["runtime"]
need = rt.require
catalog = json.loads((here / "ten-lock.json").read_text(), object_pairs_hook=rt.unique_json)
need(rt.digest(catalog) == rt.TEN_LOCK, "catalog_changed")
records = dict(catalog["system"], **catalog["reference"]["entries"])
supplement = sorted(p for p,r in records.items() if r["kind"]=="f" and not r.get("sha256"))


def azure_path(p):
    return p in ("/usr/bin/az","/opt/az") or p.startswith("/opt/az/")


def azure_catalog():
    import posixpath
    tree=json.loads((here/"azure-tree.json").read_text(),object_pairs_hook=rt.unique_json)
    pin=catalog["azureTree"]
    need(pin["archive"]==catalog["packages"]["az"]["sha256"] and len(tree)==pin["count"]
         and rt.digest(tree)==rt.AZURE_TREE==pin["digest"]
         and rt.digest({p:v["kind"] for p,v in tree.items()})==rt.AZURE_TYPES==pin["types"],"azure_pin")
    for path,r in tree.items():
        parent=posixpath.dirname(path)
        need(azure_path(path) and posixpath.normpath(path)==path and
             (tree.get(parent) or records[parent])["kind"]=="d","azure_parent")
        if r["kind"]=="s":
            target=r["link"]
            need(target and "/" not in target and target not in (".","..")
                 and tree[parent+"/"+target]["kind"]=="f","azure_target")
    for path,sha in rt.ten_members()["az"].items():
        need(tree[path]["sha256"]==sha,"azure_member")
    need(tree["/opt/az/bin/python3"]["link"]=="python3.14","azure_python")
    return tree


def recipe():
    """Known inputs only. Never use this partial catalog as a measurement."""
    abi=catalog["abi"]
    deps={name:{} for name in rt.TEN_TOOLS}

    def visit(tool,record):
        for soname in record["needed"]:
            target=abi["links"][soname]
            if target not in deps[tool]:
                provider=abi["providers"][target]
                deps[tool][target]=provider["sha256"]
                visit(tool,provider)

    for key,record in abi["importers"].items():
        if key.startswith("./"):
            deps["az"][key[1:]]=record["sha256"]
            visit("az",record)
        else:
            visit(key,record)
    visit("vercel",next(iter(catalog["node"]["members"].values())))
    return dict(azureTree=catalog["azureTree"],profile=rt.TEN_LOCK,image=rt.TEN_IMAGE,manifest=rt.TEN_MANIFEST,
                path=rt.TEN_PATH,measure=supplement,knownDependencies=deps,
                members=rt.ten_members(),tools=rt.TEN_TOOLS)


def prepare(m):
    """Convert independent build observations to the exact signed wire format."""
    need(set(m)==set("org base control publicKey issued validUntil boundary reviewedInstructions "
                     "files stability path home probes dependencies checks findings".split()),"input_fields")
    base, control, rows = m["base"],m["control"],m["files"]
    need(set(base)=={"name","id","checkpoint","marker","approvedClean"}
         and all(re.fullmatch(rt.slug,s) for s in (m["org"],base["name"],base["id"]))
         and re.fullmatch(r"-----BEGIN PUBLIC KEY-----\n[A-Za-z0-9+/=\n]+-----END PUBLIC KEY-----\n?",
                          m["publicKey"]), "build_identity")
    project=dict(org=m["org"],name=base["name"],id=base["id"],base=base,destination="inventory-review")
    if project["name"]==project["destination"]:
        project["destination"]="inventory-review-alt"
    rt._validate_fork_local(project)
    full=rt.base_reference(project,control)
    need(control["config"]["image_url"]==rt.TEN_IMAGE and control["rootfs_volume_id"],"image")
    req=dict(validUntil=m["validUntil"],stage="fresh-build-v1",profile=rt.TEN_LOCK,
             image=rt.TEN_IMAGE,manifest=rt.TEN_MANIFEST,org=m["org"],base=base,target=base["id"])
    need(set(m["dependencies"])==set(m["probes"])==set(rt.TEN_TOOLS),"missing_tools")
    # Validate complete physical rows before reducing them to the signed
    # commitment and the existing ABI/command cross-checks.
    tree=azure_catalog()
    observed={p:r for p,r in rows.items() if azure_path(p)}
    need(rt.digest(observed)==rt.AZURE_TREE,"azure_drift")
    core=set(rt.ten_members()["az"])|{p[1:] for p in catalog["abi"]["importers"] if p.startswith("./")}
    rows={p:r for p,r in rows.items() if not azure_path(p) or p in core}
    hashes={p:r["sha256"] for p,r in rows.items() if r["kind"]=="f"}
    aliases={p:"/"+r["link"].lstrip("/") for p,r in records.items() if r["kind"]=="h"}
    for path,target in aliases.items():
        need(hashes.pop(path)==hashes[target],"alias_bytes")
    stability={}
    need(set(m["stability"])==set(records),"stability_paths")
    for path,samples in m["stability"].items():
        need(set(samples)=={"before","descriptor","after"},"stability_fields")
        stability[path]={}
        for phase,st in samples.items():
            need(st["kind"]==rows[path]["kind"],"physical_type")
            if path in aliases:
                target=m["stability"][aliases[path]][phase]
                need(rt.digest(st)==rt.digest(target),"alias_identity")
            stability[path][phase]=dict(st,kind=records[path]["kind"])
    marker=hashes.pop("/home/sprite/.clean-base")
    layout={p:dict(kind="f",uid=rows[p]["uid"],gid=rows[p]["gid"],mode=rows[p]["mode"],links=1)
            for p in hashes if p not in records}
    deps={}
    selections={}
    tools={}
    known=recipe()["knownDependencies"]
    for name,pin in rt.TEN_TOOLS.items():
        paths=m["dependencies"][name]
        need(type(paths) is list and paths and len(paths)==len(set(paths)),"dependency_list")
        for path in paths:
            if azure_path(path):
                need(name=="az" and tree[path]["kind"]=="f","azure_dependency")
        deps[name]={p:hashes[p] for p in paths if not azure_path(p) or p in core}
        need(all(deps[name].get(k)==v for k,v in known[name].items()),"inconsistent_imports")
        sample=m["probes"][name]
        need(set(sample)=={"version","searched","probe","closure","stable","privilege"},"probe_fields")
        probe=sample["probe"]
        target=probe["resolved"]
        attrs={k:rows[target][k] for k in ("kind","mode","uid","gid")}
        tools[name]=dict(pin,version=sample["version"],probe=probe,file=dict(attrs,links=1),
                         closure=sample["closure"],stable=sample["stable"],privilege=sample["privilege"])
        selections[name]=dict(searched=sample["searched"],executable=target,
                              sha256=hashes[target],dependencies=deps[name])
    policy=dict(publicKey=m["publicKey"],profile=rt.TEN_LOCK,org=m["org"],base=base,
                volume=control["rootfs_volume_id"],dependencies=deps,layout=layout,
                supplement={p:hashes[p] for p in supplement},boundary=m["boundary"],
                reviewedInstructions=m["reviewedInstructions"])
    findings=m["findings"]
    need(set(findings)==set("extras violations unexpected shadowed writable unreviewed missing".split()),
         "missing_findings")
    obs=dict(azureTree=rt.digest(observed),files=hashes,links={p:r["link"] for p,r in rows.items() if r["kind"]=="s"},
             layout=layout,directories=sorted(p for p,r in rows.items() if r["kind"]=="d"),
             selections=selections,protectedBy=m["boundary"],operation=rt.digest(req),
             target=base["id"],stage=req["stage"],marker=dict(owner=1001,mode="0600",kind="f",
             links=1,sha256=marker),**{k:v for k,v in findings.items() if k not in ("extras","violations")})
    report=dict(request=req,issued=m["issued"],reference=catalog["reference"],system=catalog["system"],
                boundary="owner-build-only",home=m["home"],path=m["path"],checks=m["checks"],
                extras=findings["extras"],violations=findings["violations"],stability=stability,
                tools=tools,observations=obs,seal=dict(volume=policy["volume"],checkpoint=full,
                parent=base["id"],marker=base["marker"],profile=rt.TEN_LOCK,scope="separate-template-only"))
    rt.validate_fresh_inventory(policy,report,req)
    rt.validate_report(report,dict(checkpoint=full),"fork",base,True,True,control)
    expected=rt.fresh_expected(report,"child",None)[0]
    need(rt.digest(rows)==rt.digest(expected),"unmatched_measurement")
    return dict(policy=policy,report=report)


def message(review):
    return ("Moonpool/v2/"+rt.digest(review["policy"])+"/"+rt.digest(review["report"])).encode("ascii")


def finish(measurements,review,signature):
    need(rt.digest(prepare(measurements))==rt.digest(review),"changed_review")
    rt.ten_signature(review["policy"],review["report"],signature)
    return dict(review,signature=signature)


def write(path,data):
    fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
    with os.fdopen(fd,"wb") as f:
        f.write(data)


def main(args):
    os.umask(0o077)
    need(len(args)==2 and args[0] in ("recipe","prepare","finish"),"usage")
    directory=Path(args[1])
    st=directory.lstat()
    need(directory.is_dir() and not directory.is_symlink() and st.st_uid==os.getuid()
         and not st.st_mode&0o077,"private_directory")
    if args[0]=="recipe":
        write(directory/"recipe.json",json.dumps(recipe(),sort_keys=True,indent=2).encode())
        return
    read=lambda name:rt.private_json(directory/name)
    m=read("measurements.json")
    if args[0]=="prepare":
        review=prepare(m)
        write(directory/"review.json",json.dumps(review,sort_keys=True,indent=2).encode())
        write(directory/"message.bin",message(review))
    else:
        env=finish(m,read("review.json"),read("signature.json"))
        write(directory/("build-"+rt.digest(env)+".json"),json.dumps(env,sort_keys=True).encode())


if __name__=="__main__":
    try:
        main(sys.argv[1:])
    except Exception as error:
        sys.exit(error.code if isinstance(error,rt.SafeError) else "incomplete input or output already exists")

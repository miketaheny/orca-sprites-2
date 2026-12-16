"""Only the issuer and external effects are simulated. No guest code runs."""
import copy
import json
import runpy
import time
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

legacy = runpy.run_path("test.py")
rt = legacy["rt"]
lock = json.loads(Path("ten-lock.json").read_text())
revision = "a" * 40
checkpoint = "cp:dm9sMQ:v1"


def metadata():
    endpoint = dict(endpoint=dict(port=8080, protocol="http"), restart="always", desired_state="running")
    service = dict(endpoint, exposure="authenticated", grants=[],
                   internal_url="http://test.sprite.internal", public_url="https://test.sprites.app")
    cfg = dict(init="auto", auto_idle=True, ephemeral_disk=False, image_visibility="public",
               image_url=rt.TEN_IMAGE, max_cpus=8, max_disk_gb=100, max_ram_gb=8)
    return dict(legacy["metadata"], rootfs_volume_id="vol1", current_checkpoint_id=checkpoint,
                config=cfg, services=dict(http=service), labels=[], secret_env_names=[],
                service_manifest=dict(services=dict(http=endpoint), updated_at=1, generation="g"),
                access_policy=dict(required_labels=[]), url_settings=dict(auth="sprite", private_access="admins"))


def proof(req):
    data = copy.deepcopy(lock)
    stats = {}
    for i,(path,rec) in enumerate({**data["system"], **data["reference"]["entries"]}.items(), 1):
        st = dict(device=1, inode=i, links=1, mtime_ns=10, ctime_ns=20,
                  size=rec.get("bytes", rec.get("size")), uid=rec["uid"], gid=rec["gid"],
                  mode=rec["mode"], kind=rec["kind"])
        stats[path] = dict(before=st, descriptor=st.copy(), after=st.copy())
    for v in stats["/usr/bin/coreutils"].values():
        v["links"]=116
    for path,r in data["system"].items():
        if r["kind"]=="h":
            stats[path]={k:dict(v,kind="h") for k,v in stats["/usr/bin/coreutils"].items()}
    return dict(request=copy.deepcopy(req), issued=int(time.time()), reference=data["reference"],
                system=data["system"], boundary="external-readonly-through-operation",
                home="/home/sprite", path="/opt/moonpool/bin:/usr/local/bin:/usr/bin:/bin",
                extras=[], violations=[], stability=stats,
                seal=dict(volume="vol1",checkpoint=checkpoint,parent="sprite-one",marker="clean",
                          profile=rt.TEN_LOCK,scope="separate-template-only"),
                checks=["sealed-parent","exclusive","stable-no-follow","no-unexpected-mounts-or-hardlinks",
                        "no-shadowing","no-credentials","no-startup-injection","instructions-reviewed",
                        "no-listeners","marker-exact-0600-single","clean-environment","protected-helpers",
                        "fresh-child-key" if req["stage"] in ("seed","transfer") else "no-inherited-keys"],
                tools={k:dict(pin,file=dict(kind="f",mode="0755",uid=1001 if k in ("agy","codex") else 0,
                                            gid=1001 if k in ("agy","codex") else 0,links=1),
                              probe=dict(command=pin["command"],resolved=pin["target"],exit=0,
                                         environment="clean-non-login",writes=[],downloads=[]),
                              closure="sealed-and-reviewed",
                              stable="fd-and-path",privilege="guest-immutable") for k,pin in data["pins"].items()})


import base64
import hashlib
import os
import subprocess
import threading
measure = runpy.run_path("measure.py")["measure"]


def ssl(args, data=b""):
    return subprocess.run(["/usr/bin/openssl",*args],input=data,stdout=subprocess.PIPE,
                          stderr=subprocess.DEVNULL,env={"OPENSSL_CONF":"/dev/null"},
                          check=True,timeout=15).stdout


def build_policy(key, base, sample):
    # Missing real hashes and closure records are simulated at the builder,
    # never substituted in the catalog. Test keys exist only for this suite.
    files = dict(lock["system"],**lock["reference"]["entries"])
    supplement = {p:sample for p,r in files.items() if r["kind"]=="f" and not r.get("sha256")}
    libraries = {k:v["sha256"] for k,v in lock["abi"]["providers"].items()}
    deps = {k:{"/opt/moonpool/deps/"+k:sample} for k in lock["pins"]}
    deps["az"].update(libraries)
    deps["az"].update({k[1:]:v["sha256"] for k,v in lock["abi"]["importers"].items() if k.startswith("./")})
    paths=set().union(*(set(v) for v in deps.values()),*(set(v) for v in rt.ten_members().values()))
    layout={p:dict(mode="0644" if p.endswith(".py") else "0755",uid=0,gid=0,links=1,kind="f")
            for p in paths if p not in files}
    return dict(publicKey=key,layout=layout,profile=rt.TEN_LOCK,org="example",base=base,volume="vol1",
                dependencies=deps,supplement=supplement,boundary=hashlib.sha256(b"inert-boundary").hexdigest(),
                reviewedInstructions=[rt.TEN_TREE,rt.TEN_SYSTEM])


def observe(req, policy, samples):
    records = dict(lock["system"],**lock["reference"]["entries"])
    files = {p:r.get("sha256") or policy["supplement"][p]
             for p,r in records.items() if r["kind"]=="f"}
    links = {p:r["link"] for p,r in records.items() if r["kind"]=="s"}
    tools = {}
    for name,pin in lock["pins"].items():
        members = pin["members"]
        if name == "az":
            files.update({k[1:]:v for k,v in members.items()})
        elif name == "vercel":
            files["/opt/moonpool/bin/node"] = members["node"]
            files[pin["command"]] = members["launcher"]
            files["/opt/moonpool/bin/node_modules/@vercel/vc-native-linux-x64/bin/vercel"] = members["package/bin/vercel"]
        elif name == "tailscale":
            files.update({"/opt/moonpool/bin/"+k.split("/")[-1]:v for k,v in members.items()})
        else:
            files[pin["target"]] = next(iter(members.values()))
        deps = dict(policy["dependencies"][name])
        deps["/opt/moonpool/deps/"+name] = samples[name]
        files.update(deps)
        search = [d+"/"+name for d in ("/opt/moonpool/bin","/usr/local/bin","/usr/bin")]
        tools[name] = dict(searched=search[:search.index(pin["command"])+1],executable=pin["target"],
                           sha256=files[pin["target"]],dependencies=deps)
    return dict(azureTree=rt.AZURE_TREE,files=files,links=links,layout=copy.deepcopy(policy["layout"]),directories=sorted(p for p,r in records.items() if r["kind"]=="d"),
                selections=tools,protectedBy=policy["boundary"],operation=rt.digest(req),
                target=req["target"],stage=req["stage"],
                marker=dict(owner=1001,mode="0600",links=1,kind="f",sha256=hashlib.sha256(b"clean\n").hexdigest()),
                unexpected=[],shadowed=[],writable=[],unreviewed=[],missing=[])


class Ten(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        temp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(temp.cleanup)
        cls.signer = Path(temp.name)/"ephemeral"
        cls.signer.touch(mode=0o600,exist_ok=False)
        cls.signer.write_bytes(ssl(["genrsa","3072"]))
        cls.signer.chmod(0o600)
        cls.public = ssl(["rsa","-in",str(cls.signer),"-pubout"]).decode()

    def receipt(self,req,issue=proof,change=None):
        x = issue(req)
        fd = os.open(self.samples,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
        try:
            x["observations"] = observe(req,self.policy,measure(fd,lock["pins"]))
        finally:
            os.close(fd)
        if change:
            change(x)
        msg=("Moonpool/v2/"+rt.digest(self.policy)+"/"+rt.digest(x)).encode()
        sig=ssl(["dgst","-sha256","-sign",str(self.signer)],msg)
        return json.dumps(dict(policy=self.policy,report=x,signature=base64.b64encode(sig).decode())).encode()

    def signer_input(self,issue=proof):
        return patch.object(rt,"ten_collect",lambda req:self.receipt(req,issue))


    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        rt.root = Path(tmp.name)
        rt.fly = "inert"
        self.base = dict(id="sprite-one",name="sandbox",marker="clean",checkpoint="v1",approvedClean=True)
        self.real_save = rt.save
        self.samples = rt.root/"samples"
        self.samples.mkdir()
        for name in lock["pins"]:
            (self.samples/name).write_bytes(b"inert")
        self.policy = build_policy(self.public,self.base,hashlib.sha256(b"inert").hexdigest())
        self.p = dict(legacy["project"], base=self.base, destination="garden")
        self.meta = metadata()
        self.row = dict(legacy["project"], destination="garden",kind="fork",key="a"*32)
        for name in ("run","execute","save","checkpoint","info"):
            stub = patch.object(rt,name)
            setattr(self,name,stub.start())
            self.addCleanup(stub.stop)
        if self._testMethodName != "test_untrusted_local_records_and_launch":
            trust=patch.object(rt,"TEN_APPROVALS",frozenset([rt.digest(self.policy)]))
            trust.start()
            self.addCleanup(trust.stop)
        self.execute.return_value = 0
        self.info.side_effect = lambda p: (self.meta if p["id"] == self.base["id"] else
            dict(metadata(),name=p["name"],id=p["id"],rootfs_volume_id="volume-"+p["id"],
                 fork_origin=dict(checkpoint_id=checkpoint,source_compute_ref=self.base["id"])))

    def test_signed_receipt(self):
        with self.signer_input():
            self.assertEqual(rt.ten_check(self.p,"plan"),rt.TEN_LOCK)

    def test_mailbox_end_to_end(self):
        # No patch to collection or verification. Only the independent signer
        # and provider effects are simulated. The sender owns reply cleanup.
        seen=[]
        def respond():
            deadline=time.monotonic()+8
            while len(seen)<3 and time.monotonic()<deadline:
                for query in rt.root.glob("challenge-*"):
                    try:
                        req=json.loads(query.read_bytes())
                    except (OSError,ValueError):
                        continue
                    if req["nonce"] in seen:
                        continue
                    seen.append(req["nonce"])
                    work=rt.root/"pending"
                    work.write_bytes(self.receipt(req))
                    work.chmod(0o600)
                    work.rename(rt.root/("receipt-"+req["nonce"]))
                time.sleep(.01)
        sender=threading.Thread(target=respond)
        sender.start()
        try:
            row=self.fork("garden")
        finally:
            sender.join()
        self.assertEqual(row["state"],"success")
        self.assertEqual(len(set(seen)),3)
        self.run.assert_called_once()

    def test_signature_issuer_and_replay(self):
        def tamper(req):
            x=json.loads(self.receipt(req))
            x["report"]["issued"] -= 1
            return json.dumps(x).encode()
        def wrong_key(req):
            x=json.loads(self.receipt(req))
            x["policy"]["publicKey"]="untrusted"
            return json.dumps(x).encode()
        def bad_signature(req):
            x=json.loads(self.receipt(req))
            x["signature"]=base64.b64encode(bytes(384)).decode()
            return json.dumps(x).encode()
        cache=[]
        def replay(req):
            if not cache:
                cache.append(self.receipt(req))
            return cache[0]
        with patch.object(rt,"ten_collect",replay):
            rt.ten_check(self.p,"plan")
        for fn,error in ((tamper,"ten_signature"),(wrong_key,"ten_issuer"),
                         (bad_signature,"ten_signature"),(replay,"ten_replay")):
            with patch.object(rt,"ten_collect",fn),self.assertRaisesRegex(rt.PreFlightError,error):
                rt.provision(self.p,self.row,None)
        self.run.assert_not_called()

    def test_receipt_inventory(self):
        for edit in (
                lambda o:o["links"].pop("/usr/local/bin/codex"),
                lambda o:o["files"].pop("/usr/bin/dash"),
                lambda o:o["files"].pop("/home/sprite/.codex/AGENTS.md"),
                lambda o:o["marker"].update(links=True),
                lambda o:o["layout"]["/opt/moonpool/bin/node"].update(mode="0777"),
                lambda o:o["layout"]["/opt/moonpool/bin/grok"].update(uid=1001),
                lambda o:o["selections"]["vercel"].update(dependencies={}),
                lambda o:o["selections"]["grok"].update(executable="/usr/local/bin/grok"),
                lambda o:o["selections"]["gh"].update(searched=["/usr/local/bin/gh"]),
                lambda o:o.update(protectedBy="self"),
                lambda o:o["files"].pop("/opt/moonpool/bin/tailscaled"),
                lambda o:o["files"].update({"/opt/moonpool/bin/node":"0"*64}),
                lambda o:o.update(operation="foreign")):
            def collect(req):
                def change(x):
                    if req["stage"]=="fork":
                        edit(x["observations"])
                return self.receipt(req,change=change)
            with patch.object(rt,"ten_collect",collect),self.assertRaisesRegex(rt.PreFlightError,"ten_observations"):
                rt.provision(self.p,self.row,None)
        self.run.assert_not_called()

    def test_wrong_origin(self):
        def foreign(target):
            if target["id"] == self.base["id"]:
                return self.meta
            return dict(metadata(),name=target["name"],id=target["id"],rootfs_volume_id="child-vol",
                        fork_origin=dict(source_compute_ref="wrong",checkpoint_id=checkpoint))
        self.info.side_effect=foreign
        with self.signer_input():
            row=self.fork("garden")
        self.assertEqual(row["state"],"unknown")
        self.execute.assert_not_called()
        self.run.assert_called_once()

    def test_build_samples(self):
        path=self.samples/"rex"
        with self.signer_input():
            path.write_bytes(b"changed")
            with self.assertRaisesRegex(rt.PreFlightError,"ten_observations"):
                rt.provision(self.p,self.row,None)
            path.unlink()
            self.assertRaises(rt.PreFlightError,rt.provision,self.p,self.row,None)
            path.symlink_to("az")
            self.assertRaises(rt.PreFlightError,rt.provision,self.p,self.row,None)
            path.unlink()
            os.link(self.samples/"az",path)
            self.assertRaises(rt.PreFlightError,rt.provision,self.p,self.row,None)
            path.unlink()
            path.write_bytes(b"inert")
            (self.samples/".unknown").write_bytes(b"inert")
            self.assertRaises(rt.PreFlightError,rt.provision,self.p,self.row,None)
        self.run.assert_not_called()

    def test_approved_wrong_candidate(self):
        self.policy["base"]=dict(self.base,id="other")
        with patch.object(rt,"TEN_APPROVALS",frozenset([rt.digest(self.policy)])),self.signer_input():
            with self.assertRaisesRegex(rt.PreFlightError,"ten_wrong_build"):
                rt.provision(self.p,self.row,None)
        self.run.assert_not_called()

    def test_controller_plan_with_signature(self):
        a=runpy.run_path("agency.py",init_globals={"shared_runtime":rt})["handle"].__globals__
        policy=dict(item=dict(bot="helper"),bots=["helper"],number="1",repos=["example/garden"],
                    bases=dict(sandbox=dict(org="example",base=self.base)),default="sandbox",preview=False,port=5173)
        source=dict(repo="example/garden",revision=revision,stack="unknown",manager="ambiguous",
                    dev="none",detectedPort=None)
        with patch.dict(a,workspace=lambda _:dict(workspace="one"),read=lambda _:dict(projects=[]),
                        inspect_repo=lambda _:source,item=lambda _:({},[dict(id="e1")])),self.signer_input():
            plan=a["plan_project"](policy,dict(repo=source["repo"],slot="ws-"+"a"*16,destination="garden"))
        self.assertIn("decision",plan)
        self.assertEqual(self.save.call_args.args[1]["plan"]["templateProfile"],rt.TEN_LOCK)
        self.run.assert_not_called()

    def test_mailbox_refuses_link_and_unsafe_permissions(self):
        req=dict(nonce="1"*64)
        path=rt.root/("receipt-"+req["nonce"])
        path.symlink_to(self.samples/"rex")
        self.assertRaises(rt.SafeError,rt.ten_collect,req)
        path.unlink()
        path.write_bytes(b"inert")
        path.chmod(0o644)
        self.assertRaises(rt.SafeError,rt.ten_collect,req)
        self.run.assert_not_called()

    def test_pins(self):
        self.assertEqual(rt.digest(lock),rt.TEN_LOCK)
        self.assertEqual(len(lock["reference"]["entries"]),194)
        self.assertEqual(set(rt.TEN_TOOLS),set("gh codex agy rex tailscale railway supabase grok az vercel".split()))
        self.assertEqual(lock["image"]["codename"],"resolute")
        self.assertEqual(lock["reference"]["image"],rt.TEN_IMAGE)
        self.assertEqual(lock["reference"]["manifest"],rt.TEN_MANIFEST)
        self.assertEqual(lock["pins"],rt.TEN_TOOLS)
        for k,pin in rt.TEN_TOOLS.items():
            self.assertIn(pin["command"],rt.ten_shell())
            if "image_target" in lock["packages"][k]:
                self.assertIn(lock["system"][pin["target"]]["sha256"],pin["members"].values())

    def test_untrusted_local_records_and_launch(self):
        self.p["proof"] = proof(dict(stage="plan"))
        self.assertEqual(len(rt.ten_readiness(self.p)),11)
        for _ in range(2):
            with self.assertRaises(rt.SafeError):
                rt.launch(self.p,"fork",[],None)
        self.assertRaises(rt.SafeError,rt.provision,self.p,self.row,None)
        self.run.assert_not_called()
        self.info.assert_not_called()
        self.save.assert_not_called()

    def reject(self, change):
        def issuer(req):
            x = proof(req)
            if req["stage"] == "fork":
                change(x)
            return x
        with self.signer_input(issuer):
            self.assertRaises(rt.PreFlightError,rt.provision,self.p,self.row,None)
        self.run.assert_not_called()
        self.execute.assert_not_called()

    def test_every_tool(self):
        for k in rt.TEN_TOOLS:
            with self.subTest(tool=k):
                self.reject(lambda x:x["tools"].pop(k))
                self.reject(lambda x:x["tools"][k].update(members={}))
                self.reject(lambda x:x["tools"][k].update(command="/tmp/shadow"))
                self.reject(lambda x:x["tools"][k].pop("probe"))
                self.reject(lambda x:x["tools"][k]["file"].update(links=2))
                self.reject(lambda x:x["tools"][k]["probe"].update(downloads=["fallback"]))

    def test_tree_and_proof(self):
        path = "/home/sprite/.codex/AGENTS.md"
        for change in (
            lambda x:x.update(issued=0),lambda x:x["request"].update(nonce="old"),
            lambda x:x["request"].update(profile="unknown"),lambda x:x.update(boundary="writable"),
            lambda x:x["seal"].update(volume="other"),lambda x:x["seal"].update(marker="other"),
            lambda x:x.update(path="/tmp:"+rt.TEN_PATH),lambda x:x["checks"].remove("no-credentials"),
            lambda x:x["checks"].remove("no-unexpected-mounts-or-hardlinks"),
            lambda x:x["extras"].append(".azure"),lambda x:x["extras"].append(".codex/tmp"),
            lambda x:x["reference"]["entries"][path].update(sha256="0"*64),
            lambda x:x["reference"]["paths"].popitem(),lambda x:x["system"].pop("/etc/bash.bashrc"),
            lambda x:x["system"]["/usr/local/bin/codex"].update(link="/tmp/escape"),
            lambda x:x["stability"][path]["after"].update(inode=0),
            lambda x:x["stability"].pop(path),lambda x:x["tools"]["grok"].update(version="1.0.44"),
        ):
            self.reject(change)

    def test_control_drift(self):
        for key,val in [("id","other"),("current_checkpoint_id","cp:v1"),("rootfs_volume_id","other"),
                        ("config",dict(self.meta["config"],image_url="wrong"))]:
            self.meta=dict(metadata(),**{key:val})
            self.reject(lambda x:None)

    def fork(self, name):
        self.p.update(destination=name,workspace=name)
        row = dict(self.row, destination=name, workspace=name)
        self.run.return_value=json.dumps(dict(sprite_name=name,sprite=dict(id="child-"+name),checkpoint="v1"))
        rt.supervise(self.p,row,None,False)
        return row

    def test_after_fork_no_retry(self):
        def issuer(req):
            x = proof(req)
            if req["stage"] == "child":
                x["tools"].pop("az")
            return x
        with self.signer_input(issuer):
            row=self.fork("garden")
        self.assertEqual(row["state"],"unknown")
        self.assertNotIn("beforeSubmission",row)
        self.assertNotIn("linked",row)
        self.run.assert_called_once()
        self.execute.assert_not_called()

    def test_two_first_checkouts_and_drift(self):
        for name in ("garden","orchard"):
            with self.signer_input():
                row=self.fork(name)
                self.assertEqual(row["state"],"success")
                child=rt.select(dict(projects=[self.p]),name,[row])
                self.assertEqual(child["id"],"child-"+name)
                script=self.execute.call_args.args[1]
                self.assertIn("ssh-keygen -q",script)
                self.assertIn(".git-credentials",script)
                self.assertIn(".clean-base",script)
                self.assertNotIn("in .ssh .codex ",script)
                seed=dict(kind="seed",revision=revision,port=4444,key="b"*32)
                count=self.execute.call_count
                with self.signer_input(lambda req:dict(proof(req),extras=[".ssh"])):
                    self.assertRaises(rt.SafeError,rt.setup_job,child,seed,b"inert")
                self.assertEqual(count,self.execute.call_count)
                rt.setup_job(child,seed,b"inert")
                self.assertIn("checkout --detach "+revision,self.execute.call_args.args[1])
        self.assertEqual(self.run.call_count,2)



    def inventory(self,age=0,bad=False):
        req=dict(validUntil=int(time.time())-age+3600,stage="fresh-build-v1",profile=rt.TEN_LOCK,image=rt.TEN_IMAGE,manifest=rt.TEN_MANIFEST,
                 org="example",base=self.base,target=self.base["id"])
        def build(x):
            x.update(boundary="owner-build-only",issued=int(time.time())-age)
            for tool in x["tools"].values():
                tool["privilege"]="owner-build-only"
            for path,stats in x["stability"].items():
                if path=="/usr/bin/coreutils" or x["system"].get(path,{}).get("kind")=="h":
                    for st in stats.values():
                        st["links"]=116
        env=json.loads(self.receipt(req,change=build))
        if bad:
            env["signature"]=base64.b64encode(bytes(384)).decode()
        self.build=env["report"]
        self.inventory_id=rt.digest(env)
        path=rt.root/("build-"+self.inventory_id+".json")
        path.write_text(json.dumps(env))
        path.chmod(0o600)
        pin=patch.object(rt,"FRESH_POLICIES",frozenset([rt.digest(self.policy)]))
        pin.start()
        self.addCleanup(pin.stop)
        self.observe=patch.object(rt,"fresh_exchange",side_effect=self.child_report)
        self.exchange=self.observe.start()
        self.addCleanup(self.observe.stop)
        return path

    def child_report(self,p,q):
        stage="seed" if q["metadata"] else "child"
        files=rt.fresh_expected(self.build,stage,p["id"])[0]
        return dict(binding=q["binding"],files=files,azureTree=rt.AZURE_TREE,commands={k:v["command"] for k,v in lock["pins"].items()})

    def scope(self,name):
        key=hashlib.sha256(name.encode()).hexdigest()[:32]
        self.p.update(workspace=name,destination=name,onboarding=key,
                      _fresh=dict(mode="fresh-fork",inventory=self.inventory_id,plan=key,revision=revision,
                                  workspace=name,destination=name,org="example"))
        self.row.update(plan=key,revision=revision,key=key)
        return dict(plan=key,kind="seed",revision=revision,port=4444,key="b"*32)

    def test_provider_reference(self):
        b=dict(self.meta,org_id="org",ref="parent",fork_root_compute_id="root",fork_depth=0)
        c=dict(b,name="garden",id="new",ref="child",created_at_ms=1,fork_depth=1,
               rootfs_volume_id="second",fork_origin=dict(source_compute_ref="parent",checkpoint_id="v1"))
        out=dict(sprite_name="garden",checkpoint="v1",sprite={k:v for k,v in c.items() if k!="id"})
        result=rt.reconcile_origin(self.p,b,c,out,checkpoint)
        self.assertEqual(result["fork_origin"],dict(source_compute_ref=b["id"],checkpoint_id=checkpoint))
        for change in [dict(ref="other"),dict(id=b["id"]),dict(fork_depth=2),dict(org_id="bad"),
                       dict(fork_origin={}),dict(rootfs_volume_id="vol1"),dict(created_at_ms=2)]:
            self.assertRaises(rt.SafeError,rt.reconcile_origin,self.p,b,dict(c,**change),out,checkpoint)
        for change in [dict(ref="bad"),dict(current_checkpoint_id="v1"),dict(id="other")]:
            self.assertRaises(rt.SafeError,rt.reconcile_origin,self.p,dict(b,**change),c,out,checkpoint)

    def test_isolated_probe(self):
        self.inventory()
        self.scope("garden")
        self.fork("garden")
        script=self.execute.call_args.args[1]
        probe=script[script.index("scratch=$(mktemp"):script.index("command -v ssh-keygen")]
        import subprocess
        for status in (0,1):
            check='set -eu\ncodex() { echo "$CODEX_HOME"; mkdir "$CODEX_HOME/tmp"; return '+str(status)+'; }\n'
            run=subprocess.run(["sh","-c",check+probe],capture_output=True,text=True)
            self.assertEqual(run.returncode,status)
            self.assertTrue(run.stdout.startswith("/tmp/moonpool."))
            self.assertFalse(Path(run.stdout.strip()).exists())

    def test_fresh_pair(self):
        self.inventory()
        for name in ("garden","orchard"):
            seed=self.scope(name)
            row=self.fork(name)
            self.assertEqual(row["state"],"success")
            child=rt.select(dict(projects=[{k:v for k,v in self.p.items() if k!="_fresh"}]),name,[row])
            rt.setup_job(child,seed,b"inert")
            self.assertIn("checkout --detach "+revision,self.execute.call_args.args[1])
            count=self.execute.call_count
            self.assertRaises(rt.SafeError,rt.setup_job,child,seed,b"inert")
            self.assertEqual(self.execute.call_count,count)
            self.assertNotEqual(self.fork(name)["state"],"success")
        self.assertEqual(self.run.call_count,2)

    def test_fresh_preflight(self):
        for age,bad in ((86401,False),(0,True),(0,False)):
            path=self.inventory(age,bad)
            self.scope("garden")
            if not age and not bad:
                path.unlink()
            self.assertNotEqual(self.fork("garden")["state"],"success")
        self.run.assert_not_called()

    def test_fresh_plan_only_owner(self):
        self.inventory()
        a=runpy.run_path("agency.py",init_globals={"shared_runtime":rt})["handle"].__globals__
        policy=dict(item=dict(bot="helper"),bots=["helper"],number="1",repos=["example/garden"],
                    bases=dict(sandbox=dict(org="example",base=self.base)),default="sandbox",preview=False,port=5173)
        source=dict(repo="example/garden",revision=revision,stack="unknown",manager="ambiguous",
                    dev="none",detectedPort=None)
        args=dict(repo=source["repo"],slot="ws-"+"a"*16,destination="garden")
        with patch.dict(a,workspace=lambda _:dict(workspace="one"),read=lambda _:dict(projects=[]),
                        inspect_repo=lambda _:source,item=lambda _:({},[dict(id="e1")])),patch.object(rt,"TEN_APPROVALS",frozenset()):
            self.assertRaises(rt.SafeError,a["plan_project"],policy,dict(args,mode="fresh-fork"))
            self.assertEqual(a["plan_project"](policy,args)["state"],"blocked")
            policy["freshBuilds"]=dict(sandbox=self.inventory_id)
            self.assertIn("compromised Sprite can lie",a["plan_project"](policy,args)["context"])
            policy["freshBuilds"]["sandbox"]=None
            self.assertRaises(rt.SafeError,a["plan_project"],policy,args)

    def test_fresh_child_mismatch(self):
        self.inventory()
        seed=self.scope("garden")
        row=self.fork("garden")
        child=rt.select(dict(projects=[{k:v for k,v in self.p.items() if k!="_fresh"}]),"garden",[row])
        for tool in lock["pins"]:
            def missing(p,q):
                x=self.child_report(p,q)
                del x["files"][lock["pins"][tool]["target"]]
                return x
            self.exchange.side_effect=missing
            self.assertRaises(rt.SafeError,rt.setup_job,child,seed,b"inert")
        for change in (lambda x:x["files"].pop("/usr/lib/cargo/bin/coreutils/["),
                       lambda x:x["files"]["/etc/sudoers.d/sprite"].update(sha256="0"*64),
                       lambda x:x.update(binding="replayed"),
                       lambda x:x["files"]["/home/sprite/project"].update(members="seeded"),
                       lambda x:x["commands"].update(grok="/usr/local/bin/grok"),
                       lambda x:x["files"]["/usr/local/bin/codex"].update(link="/tmp/out"),
                       lambda x:x["files"]["/etc/bash.bashrc"].update(sha256="bad")):
            def drift(p,q):
                x=self.child_report(p,q)
                change(x)
                return x
            self.exchange.side_effect=drift
            self.assertRaises(rt.SafeError,rt.setup_job,child,seed,b"inert")
        self.exchange.side_effect=self.child_report
        self.assertRaises(rt.SafeError,rt.setup_job,child,dict(seed,plan="other"),b"inert")
        self.assertRaises(rt.SafeError,rt.setup_job,child,dict(seed,revision="b"*40),b"inert")
        self.execute.assert_called_once()

    def test_fresh_ambiguous(self):
        self.inventory()
        seed=self.scope("garden")
        row=self.fork("garden")
        child=rt.select(dict(projects=[{k:v for k,v in self.p.items() if k!="_fresh"}]),"garden",[row])
        self.execute.side_effect=OSError
        self.assertRaises(OSError,rt.setup_job,child,seed,b"inert")
        self.assertRaises(rt.SafeError,rt.setup_job,child,seed,b"inert")
        self.assertEqual(self.execute.call_count,2)
        self.run.assert_called_once()

    def test_fresh_origin(self):
        self.inventory()
        self.scope("garden")
        original=self.info.side_effect
        self.info.side_effect=lambda p:dict(original(p),fork_origin=dict(source_compute_ref="wrong",checkpoint_id=checkpoint))
        self.assertEqual(self.fork("garden")["state"],"unknown")
        self.execute.assert_not_called()

    def test_fresh_scanner(self):
        ns=dict(__name__="fixture")
        exec(rt.fresh_argument(),ns)
        path=self.samples/"rex"
        q=dict(paths=["/rex"],counts={},metadata=[],aliases={},list=[])
        fd=os.open(self.samples,os.O_RDONLY|os.O_DIRECTORY)
        try:
            self.assertEqual(ns["scan"](fd,q)["/rex"]["sha256"],hashlib.sha256(b"inert").hexdigest())
            path.unlink()
            path.symlink_to("az")
            self.assertEqual(ns["scan"](fd,q)["/rex"]["kind"],"s")
            path.unlink()
            os.link(self.samples/"az",path)
            self.assertRaises(ValueError,ns["scan"],fd,q)
        finally:
            os.close(fd)

    def test_fresh_concurrent_claim(self):
        from concurrent.futures import ThreadPoolExecutor
        def claim(n):
            try:
                rt.fresh_claim("fresh-seed-fixture",dict(n=n))
                return True
            except rt.SafeError:
                return False
        with ThreadPoolExecutor(4) as pool:
            self.assertEqual(sum(pool.map(claim,range(8))),1)

    def test_fresh_reused_child(self):
        self.inventory()
        self.scope("garden")
        self.assertEqual(self.fork("garden")["state"],"success")
        self.scope("orchard")
        self.run.side_effect=lambda *args:json.dumps(dict(sprite_name="orchard",sprite=dict(id="child-garden"),checkpoint="v1"))
        self.assertEqual(self.fork("orchard")["state"],"unknown")
        self.execute.assert_called_once()

    def test_fresh_mixed_mode(self):
        self.inventory()
        seed=self.scope("garden")
        row=self.fork("garden")
        cfg=dict(projects=[{k:v for k,v in self.p.items() if k!="_fresh"}])
        child=rt.select(cfg,"garden",[row])
        for mixed in (dict(child,workspace="other"),dict(child,_fresh=dict(child["_fresh"],mode="independent"))):
            self.assertRaises(rt.SafeError,rt.setup_job,mixed,seed,b"inert")
        self.execute.assert_called_once()

    def test_fresh_controller_apply(self):
        self.inventory()
        a=runpy.run_path("agency.py",init_globals={"shared_runtime":rt})["handle"].__globals__
        policy=dict(account="owner",item=dict(bot="helper"),bots=["helper"],number="1",
                    repos=["example/garden"],bases=dict(sandbox=dict(org="example",base=self.base)),
                    default="sandbox",preview=False,port=5173,freshBuilds=dict(sandbox=self.inventory_id))
        source=dict(repo="example/garden",revision=revision,stack="unknown",manager="ambiguous",
                    dev="none",detectedPort=None)
        events=[dict(id="e1")]
        self.run.return_value=json.dumps(dict(sprite_name="garden",sprite=dict(id="child-garden"),checkpoint="v1"))
        def sync(p,action,active,gate,transfer_data,grant):
            row=dict(a["owner"]["identity"](p),**grant,kind=action,
                     key=("a" if action=="fork" else "b")*32,state="running",at=1)
            if action=="fork":
                row.update(destination=p["destination"])
            rt.supervise(p,row,rt.root/("op-"+row["key"]+".json"),False,transfer_data=transfer_data)
            self.assertEqual(row["state"],"success")
            return row
        with patch.object(rt,"save",self.real_save),patch.object(rt,"binary",return_value="inert"), \
             patch.dict(a,inspect_repo=lambda _:source,item=lambda _:({},events),pack=lambda _:b"inert"), \
             patch.object(rt,"launch",side_effect=sync):
            rt.save(a["policy_file"],policy)
            rt.save(a["config"],dict(projects=[]))
            slot=rt.main(dict(action="onboard",workspace="new",localPath=str(self.samples)))["hints"][0].split()[-1]
            plan=a["handle"](a["manager"],"plan",dict(slot=slot,repo=source["repo"],destination="garden"))
            ask=dict(context=plan["context"],questions=[dict(prompt=a["question"],options=a["options"])])
            bot=dict(kind="bot",botId="helper")
            events.extend([dict(id="e2",kind="commented",actor=bot,data=dict(ask=ask)),
                           dict(id="e3",kind="commented",actor=bot,data=dict(answers="e2",text=a["accept"]))])
            def apply():
                a["handle"](a["manager"],"apply",dict(decision=plan["decision"]))
            self.assertRaises(rt.SafeError,apply)
            self.run.assert_not_called()
            events[-1]["actor"]=dict(kind="owner",person=dict(accountId="owner"))
            apply()
            rt.save(a["policy_file"],dict(policy,freshBuilds={}))
            self.assertRaises(rt.SafeError,apply)
            self.execute.assert_called_once()
            rt.save(a["policy_file"],policy)
            apply()
            self.assertEqual(self.execute.call_count,2)
            self.run.assert_called_once()


    def owner_measurements(self):
        tools=runpy.run_path("inventory.py")
        self.assertEqual(tools["supplement"],[])
        data=proof(dict(stage="fresh-build-v1"))
        data["seal"]["marker"]=self.base["marker"]
        data["observations"]=observe(dict(stage="fresh-build-v1",target=self.base["id"]),
                                     self.policy,{k:hashlib.sha256(b"inert").hexdigest() for k in lock["pins"]})
        rows,aliases,counts,_=rt.fresh_expected(data,"child",None)
        rows.update(tools["azure_catalog"]())
        for p,stats in data["stability"].items():
            for st in stats.values():
                st["links"]=counts.get(p,1)
        for alias,target in aliases.items():
            data["stability"][alias]=copy.deepcopy(data["stability"][target])
            rows[alias]["sha256"]=rows[target]["sha256"]
        probes={}
        for name,t in data["tools"].items():
            probes[name]=dict(version=t["version"],probe=t["probe"],stable=t["stable"],
                              privilege="owner-build-only",closure=t["closure"],
                              searched=data["observations"]["selections"][name]["searched"])
        for name,known in tools["recipe"]()["knownDependencies"].items():
            self.policy["dependencies"][name].update(known)
        return tools,dict(org="example",base=self.base,control=self.meta,publicKey=self.public,
                         issued=int(time.time()),validUntil=int(time.time())+3600,boundary=self.policy["boundary"],
                         reviewedInstructions=self.policy["reviewedInstructions"],files=rows,
                         stability=data["stability"],path=rt.TEN_PATH,home="/home/sprite",probes=probes,
                         dependencies={k:list(v) for k,v in self.policy["dependencies"].items()},
                         checks=data["checks"],findings={k:[] for k in
                          "extras violations unexpected shadowed writable unreviewed missing".split()})

    def test_owner_roundtrip(self):
        tools,m=self.owner_measurements()
        def write(name,x):
            tools["write"](rt.root/name,json.dumps(x).encode())
        write("measurements.json",m)
        tools["main"](["prepare",str(rt.root)])
        review=rt.private_json(rt.root/"review.json")
        sig=ssl(["dgst","-sha256","-sign",str(self.signer)],(rt.root/"message.bin").read_bytes())
        write("signature.json",base64.b64encode(sig).decode())
        tools["main"](["finish",str(rt.root)])
        self.assertRaises(FileExistsError,tools["main"],["finish",str(rt.root)])
        file,=rt.root.glob("build-*.json")
        self.inventory_id=rt.digest(rt.private_json(file))
        self.scope("garden")
        self.assertRaises(rt.SafeError,rt.ten_gate,self.p,"plan")
        with patch.object(rt,"FRESH_POLICIES",frozenset([rt.digest(review["policy"])])):
            self.assertEqual(rt.ten_gate(self.p,"fork",self.meta),rt.TEN_LOCK)
            self.run.side_effect=OSError
            self.assertEqual(self.fork("garden")["state"],"unknown")
            self.assertNotEqual(self.fork("garden")["state"],"success")
            self.run.assert_called_once()
            self.execute.assert_not_called()

    def test_rule_fixed_read(self):
        ns={"__name__":"fixture"}
        exec(rt.fresh_argument(),ns)
        with patch.object(subprocess,"run") as run:
            run.return_value.stdout=json.dumps([[9],ns["RULE_HASH"]])
            self.assertEqual(ns["protected"]((9,)),lock["system"][ns["RULE"]]["sha256"])
            self.assertEqual(run.call_args.args[0][-1],ns["RULE_READ"])
            for data in ([[8],ns["RULE_HASH"]],[[9],"0"*64],[]):
                run.return_value.stdout=json.dumps(data)
                self.assertRaises(ValueError,ns["protected"],(9,))
            for err in (PermissionError(),subprocess.CalledProcessError(1,"denied")):
                run.side_effect=err
                self.assertRaises(type(err),ns["protected"],(9,))

    def test_coreutils_inodes(self):
        ns={"__name__":"fixture"}
        exec(rt.fresh_argument(),ns)
        target="/usr/bin/coreutils"
        aliases={p:target for p,r in lock["system"].items() if r["kind"]=="h"}
        self.assertEqual(len(aliases),115)
        paths=sorted([target,*aliases])
        q=dict(paths=paths,counts=dict.fromkeys(paths,116),aliases=aliases,list=[],metadata=[])
        root=rt.root/"inert"
        for p in paths:
            (root/p[1:]).parent.mkdir(parents=True,exist_ok=True)
        file=root/target[1:]
        file.write_bytes(b"sample")
        for p in aliases:
            os.link(file,root/p[1:])
        fd=os.open(root,os.O_RDONLY|os.O_DIRECTORY)
        try:
            self.assertEqual(len(ns["scan"](fd,q)),116)
            os.link(file,root/"extra")
            self.assertRaises(ValueError,ns["scan"],fd,q)
            alias=root/next(iter(aliases))[1:]
            alias.unlink()
            self.assertRaises(FileNotFoundError,ns["scan"],fd,q)
            alias.write_bytes(b"sample")
            self.assertRaises(ValueError,ns["scan"],fd,q)
            alias.unlink()
            alias.symlink_to(file)
            self.assertRaises(ValueError,ns["scan"],fd,q)
        finally:
            os.close(fd)

    def test_owner_incomplete(self):
        tools,m=self.owner_measurements()
        for mutate in (lambda x:x["files"].pop("/usr/bin/gawk"),
                       lambda x:x["probes"].pop("rex"),
                       lambda x:x["probes"]["az"]["probe"].update(exit=1),
                       lambda x:x["probes"]["grok"].update(searched=["/usr/local/bin/grok"]),
                       lambda x:x["dependencies"]["az"].clear(),
                       lambda x:x["dependencies"]["rex"].pop(),
                       lambda x:x["files"]["/home/sprite/.clean-base"].update(sha256="0"*64),
                       lambda x:x["control"].update(rootfs_volume_id="other"),
                       lambda x:x["files"]["/usr/bin/coreutils"].update(sha256="1"*64),
                       lambda x:x["stability"]["/usr/bin/coreutils"]["after"].update(inode=999),
                       lambda x:x["findings"]["extras"].append("unknown"),
                       lambda x:x.update(validUntil=0)):
            bad=copy.deepcopy(m)
            mutate(bad)
            self.assertRaises((ValueError,KeyError),tools["prepare"],bad)
        self.run.assert_not_called()


    def test_azure_physical_layout(self):
        # Inert only. Recreate every path without vendor content or executable bits.
        ns=dict(__name__="fixture")
        exec(rt.fresh_argument(),ns)
        tree=json.loads(Path("azure-tree.json").read_text())
        base=rt.root/"layout"
        base.mkdir()
        (base/"usr/bin").mkdir(parents=True)
        (base/"opt").mkdir()
        for path,row in sorted(tree.items()):
            target=base/path[1:]
            if row["kind"]=="d":
                target.mkdir(mode=0o700)
            elif row["kind"]=="s":
                target.symlink_to(row["link"])
            else:
                target.write_bytes(b"sample")
        q=dict(paths=["/usr/bin/az"],list=[],counts={},metadata=[],aliases={})
        fd=os.open(base,os.O_DIRECTORY|os.O_RDONLY)
        try:
            start=time.monotonic()
            files,measured=ns["measure_layout"](fd,q)
            duration=time.monotonic()-start
            print("Inert physical scan seconds",round(duration,3))
            self.assertLess(duration,90)
            self.assertNotEqual(measured,rt.AZURE_TREE)
            self.assertEqual(files["/usr/bin/az"]["sha256"],hashlib.sha256(b"sample").hexdigest())
            path=base/"opt/az/bin"
            path.rename(path.with_name("saved"))
            path.symlink_to("../saved")
            self.assertRaises(ValueError,ns["azure_index"],fd)
        finally:
            os.close(fd)

    def test_azure_full_roundtrip(self):
        tools,m=self.owner_measurements()
        m["dependencies"]["az"]=sorted(set(m["dependencies"]["az"])|{
            path for path,r in tools["azure_catalog"]().items() if r["kind"]=="f"})
        start=time.monotonic()
        review=tools["prepare"](m)
        sig=ssl(["dgst","-sha256","-sign",str(self.signer)],tools["message"](review))
        envelope=tools["finish"](m,review,base64.b64encode(sig).decode())
        self.build=envelope["report"]
        self.inventory_id=rt.digest(envelope)
        raw=json.dumps(envelope).encode()
        tools["write"](rt.root/("build-"+self.inventory_id+".json"),raw)
        self.assertLess(len(raw),8388608)
        print("Owner input, envelope bytes, prepare and finish seconds",len(json.dumps(m)),len(raw),
              round(time.monotonic()-start,3))
        drift=[]
        def transport(args,timeout,input_data):
            q=json.loads(input_data)
            self.assertEqual(args[-1],rt.fresh_argument())
            self.assertLess(len(args[-1].encode()),6100)
            self.assertEqual(timeout,90)
            response=self.child_report(dict(id="child-garden"),q)
            if drift:
                response["azureTree"]="0"*64
            payload=json.dumps(response).encode()
            self.assertLess(len(payload),8388608)
            print("Collector argument, stdin, stdout bytes",len(args[-1].encode()),len(input_data),len(payload))
            return 0,payload
        with patch.object(rt,"FRESH_POLICIES",frozenset([rt.digest(review["policy"])])), \
             patch.object(rt,"_run_managed",side_effect=transport):
            seed=self.scope("garden")
            with patch.object(rt,"TEN_LOCK","0"*64):
                self.assertNotEqual(self.fork("garden")["state"],"success")
                self.run.assert_not_called()
            row=self.fork("garden")
            self.assertEqual(row["state"],"success")
            child=rt.select(dict(projects=[{k:v for k,v in self.p.items() if k!="_fresh"}]),"garden",[row])
            drift.append(True)
            self.assertRaises(rt.SafeError,rt.setup_job,child,seed,b"inert")
            self.execute.assert_called_once()
            drift.clear()
            rt.setup_job(child,seed,b"inert")
            self.assertEqual(self.execute.call_count,2)
            self.run.assert_called_once()

    def test_azure_rules(self):
        tools,m=self.owner_measurements()
        tree=tools["azure_catalog"]()
        self.assertEqual([sum(v["kind"]==k for v in tree.values()) for k in "fds"],[26208,3914,7])
        special=[p for p in tree if " " in p]
        self.assertEqual(len(special),3)
        for p in special:
            bad=dict(m,files=dict(m["files"]))
            del bad["files"][p]
            self.assertRaises(ValueError,tools["prepare"],bad)
        for link in ("/tmp/payload","../python3.14","python3.13","python3"):
            bad=dict(m,files=dict(m["files"]))
            path="/opt/az/bin/python3"
            bad["files"][path]=dict(tree[path],link=link)
            self.assertRaises(ValueError,tools["prepare"],bad)
        for path in (special[0].upper(),special[0].replace(" ","  "),"/opt/az/../extra","/opt/az/.extra",
                     "/opt/az/bin/python3.14","/usr/bin/az"):
            bad=dict(m,files=dict(m["files"]))
            bad["files"][path]=dict(tree[special[0]],sha256="0"*64)
            self.assertRaises(ValueError,tools["prepare"],bad)
        m["dependencies"]["rex"].append(special[0])
        self.assertRaises(ValueError,tools["prepare"],m)


if __name__ == "__main__":
    unittest.main()

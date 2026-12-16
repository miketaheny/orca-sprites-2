"""Offline only. Never consult live accounts, Keychain, Fly or the network."""
import datetime
import json
from pathlib import Path
import runpy
import tempfile
import time
import types
import unittest
from unittest.mock import patch, Mock


def module(name):
    return types.SimpleNamespace(**runpy.run_path(name + ".py"))


h = module("headscale")
g = module("headscale_guest")
server = "https://control.example.test"
tag = "tag:fixture"
secret = "hskey-client-demo-" + "s"*40
token = "hskey-oauthtok-" + "t"*40
key = "hskey-auth-" + "k"*40


class Device(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        for attr, value in (("root", self.root), ("controller", "example")):
            p = patch.object(h.rt, attr, value)
            p.start()
            self.addCleanup(p.stop)
        p = patch.dict(h.owner["network_path"].__globals__, root=self.root)
        p.start()
        self.addCleanup(p.stop)
        self.p = dict(workspace="workspace", org="example", name="child", id="immutable")
        self.plan = dict(self.p, action="join", user="7", login="owner", origin=server,
                         api=server+"/api/v2", hostname="fixture", suffix="internal.example.org",
                         client="demo", tag=tag, binding="reviewed", nonce="a"*32, expires=int(time.time())+300)
        self.cfg = dict(controllerProfile="example", dailyOperations=2)
        h.rt.save(self.root/"config.json", self.cfg)
        self.token = dict(access_token=token, token_type="Bearer", scope="auth_keys", tags=tag, expires_in=3600)
        expiry = datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(seconds=120)
        self.caps = dict(reusable=False, ephemeral=False, preauthorized=True, tags=[tag])
        self.key = dict(key=key, keyType="auth", tags=[tag], expirySeconds=119, expires=expiry.isoformat(),
                        capabilities=dict(devices=dict(create=self.caps)))

    def test_signed_approval_expiry_and_tamper(self):
        # Isolated synthetic signer. No real trust root or agent access.
        with tempfile.TemporaryDirectory() as temp:
            base=Path(temp)
            root=base/"profile"
            root.mkdir(mode=0o700)
            signer=base/"synthetic"
            import subprocess
            subprocess.run(["/usr/bin/ssh-keygen","-q","-t","ed25519","-N","","-f",str(signer)],
                           check=True,env={"PATH":"/usr/bin:/bin","HOME":temp})
            signers=base/"moonpool-owner-signers"
            signers.write_text("moonpool-owner "+signer.with_suffix(".pub").read_text())
            signers.chmod(0o600)
            with patch.object(h.rt,"root",root):
                path=root/"device-approval.json"
                plan=dict(self.plan,profile="example",binding="b"*64,revision="c"*40)
                h.rt.save(path,plan)
                raw=path.read_bytes()
                sig=root/"device-approval.sig"
                result=subprocess.run(["/usr/bin/ssh-keygen","-Y","sign","-f",str(signer),
                                       "-n","moonpool-headscale-v1"],input=raw,capture_output=True,
                                       check=True,env={"PATH":"/usr/bin:/bin","HOME":temp})
                sig.write_bytes(result.stdout)
                sig.chmod(0o600)
                self.assertEqual(h.approval(),plan)
                with patch.object(h.time,"time",return_value=plan["expires"]),self.assertRaises(ValueError):
                    h.approval()
                h.rt.save(path,dict(plan,tag="tag:other"))
                with self.assertRaises(subprocess.CalledProcessError): h.approval()

    def test_no_issuance_when_already_registered(self):
        guest=Mock(return_value=dict(stage="verified",node="known"))
        mint=Mock()
        with patch.dict(h.enroll.__globals__,guest=guest,mint=mint):
            self.assertEqual(h.enroll(self.plan,self.cfg,self.p,{}),"verified")
            with self.assertRaises(ValueError): h.enroll(dict(self.plan,nonce="e"*32),self.cfg,self.p,{})
        mint.assert_not_called()
        self.assertEqual(guest.call_count,1)

    def test_new_device_issuance_rechecks_pin(self):
        guest=Mock(return_value=dict(stage="pending",generation="2-3-4"))
        mint=Mock()
        with patch.dict(h.enroll.__globals__,guest=guest,mint=mint,project=lambda _: ({},dict(self.p,id="other"),{})):
            with self.assertRaises(ValueError): h.enroll(self.plan,self.cfg,self.p,{})
        mint.assert_not_called()
        self.assertEqual(guest.call_count,1)

    def test_exact_origin_and_account(self):
        status = dict(BackendState="Running", Self=dict(UserID=7, Online=True),
                      User={"7":dict(ID=7, LoginName="owner")}, Peer={},
                      MagicDNSSuffix=self.plan["suffix"], CurrentTailnet=dict(MagicDNSSuffix=self.plan["suffix"]))
        prefs = dict(ControlURL=server+":443/")
        h.check_air(self.plan, prefs, status)
        for field in ("origin","login","api","suffix","user"):
            with self.assertRaises(ValueError):
                h.check_air(dict(self.plan, **{field:"wrong"}), prefs, status)
        for bad in ("http://host.local","https://api.tailscale.com","https://login.tailscale.com",
                    server+"/v2",server+"?query",server+"#fragment",server+":0","https://user@domain.test"):
            with self.assertRaises(ValueError): h.origin(bad)
        status["Peer"]["1"] = dict(HostName="fixture")
        with self.assertRaises(ValueError): h.check_air(self.plan, prefs, status)

    def test_redirect_rejected(self):
        with patch.object(h.http.client,"HTTPSConnection") as https:
            conn=https.return_value
            conn.getresponse.return_value.status=307
            with self.assertRaises(ValueError): h.request(server,h.TOKEN,b"fixture")
            self.assertEqual(conn.request.call_count,1)
            conn.close.assert_called_once()

    def exchange(self, **change):
        calls=[]
        def api(host,path,body=None,bearer=None):
            calls.append(path)
            self.assertEqual(host,server)
            if path=="/version": return dict(commit=change.get("build",h.BUILD))
            if path==h.TOKEN:
                self.assertNotIn(b"scope",body)
                self.assertIn(secret.encode(),body)
                return self.token
            self.assertEqual(path,h.KEYS)
            self.assertNotIn(secret.encode(),body)
            self.assertEqual(bearer,token)
            self.assertEqual(json.loads(body)["expirySeconds"],120)
            return self.key
        with patch.dict(h.mint.__globals__,request=api,air=Mock(),keychain=Mock(return_value=secret)):
            try: return h.mint(self.plan)
            finally: self.calls=calls

    def test_full_grant_and_expiry(self):
        self.assertEqual(self.exchange(),key)
        with self.assertRaises(ValueError): self.exchange(build="different")
        self.assertEqual(self.calls,["/version"])
        for change in [dict(scope="auth_keys oauth_keys"),dict(tags=tag+" tag:extra"),dict(scope="all")]:
            with patch.dict(self.token,change),self.assertRaises(ValueError): self.exchange()
            self.assertNotIn(h.KEYS,self.calls)
        for change in [dict(ephemeral=True),dict(reusable=True),dict(tags=[])]:
            with patch.dict(self.caps,change), self.assertRaises(ValueError): self.exchange()
        with patch.dict(self.key,expirySeconds=9999), self.assertRaises(ValueError): self.exchange()

    def test_server_expiry_precision(self):
        stamp = self.key["expires"].split("+")[0][:19]
        for n in range(10):
            fraction = "." + "123456789"[:n] if n else ""
            with patch.dict(self.key, expires=stamp + fraction + "Z"):
                self.assertEqual(self.exchange(), key)
        for suffix in [".1234567890Z", ".", "", "-04:00", "Zextra"]:
            with patch.dict(self.key, expires=stamp + suffix), self.assertRaises(ValueError):
                self.exchange()

    def test_key_only_in_pipes(self):
        with patch.object(h.rt,"_run_managed",return_value=(0,b'{"stage":"pending"}')) as run, \
                patch.object(h.rt,"fly","fly",create=True):
            h.guest(self.p,dict(key=key))
            args=run.call_args
            self.assertNotIn(key,str(args.args))
            self.assertIn(key.encode(),args.kwargs["input_data"])
            self.assertNotIn(secret,str(args))
        with patch.object(g.subprocess,"run") as run:
            g.join(["tailscale"],dict(self.plan,key=key))
            args=run.call_args
            self.assertNotIn(key,str(args.args))
            self.assertEqual(args.kwargs["input"],key.encode())
            for flag in ("--shields-up","--accept-routes=false","--accept-dns=false",
                         "--auth-key=file:/dev/stdin","--login-server="+server):
                self.assertIn(flag,args.args[0])
            with self.assertRaises(ValueError): g.join([],dict(self.plan,key=secret))

    def test_existing_pending_resume_and_no_retry(self):
        policy=dict(self.p,hostname="fixture",domain=self.plan["suffix"],approved=True,aclReviewed=False)
        self.cfg["networks"]={"child":policy}
        path=h.owner["network_path"](self.p)
        h.rt.save(path,dict(stage="sign-in",pin=h.owner["network_pin"]("child",policy),binding="b"*32))
        guest=Mock(side_effect=[dict(stage="pending",generation="1-2-3"),TimeoutError(),dict(stage="verified",node="device")])
        mint=Mock(return_value=key)
        with patch.dict(h.enroll.__globals__,guest=guest,mint=mint,project=lambda _: (self.cfg,self.p,{})):
            with self.assertRaises(TimeoutError): h.enroll(self.plan,self.cfg,self.p,{})
            self.assertEqual(h.rt.private_json(path)["stage"],"uncertain")
            with self.assertRaises(ValueError): h.enroll(dict(self.plan,nonce="f"*32),self.cfg,self.p,{})
            self.assertEqual(h.enroll(dict(self.plan,action="inspect",nonce="c"*32),self.cfg,self.p,{}),"verified")
            self.assertEqual(mint.call_count,1)
            self.assertEqual(h.rt.private_json(path)["node"],"device")
            self.assertEqual(len(h.rt.private_json(self.root/"operations.json")["attempts"]),2)
            for f in self.root.iterdir():
                for value in (token,secret,key): self.assertNotIn(value,f.read_text())

    def test_cap_and_concurrency(self):
        with h.rt.open_gate() as a,h.rt.open_gate() as b:
            self.assertFalse(h.rt.locked(a))
            self.assertTrue(h.rt.locked(b))
        h.rt.reserve()
        h.rt.reserve()
        with patch.dict(h.enroll.__globals__,guest=Mock(),mint=Mock()),self.assertRaises(ValueError):
            h.enroll(self.plan,self.cfg,self.p,{})
        self.assertFalse(h.owner["network_path"](self.p).exists())

    def test_no_registration_of_live_or_ambiguous_device(self):
        for state in ("Stopped","Starting","NeedsMachineAuth"):
            self.assertEqual(g.classify(dict(BackendState=state),self.plan),"review")
        self.assertEqual(g.classify(dict(BackendState="NeedsLogin",Self={"ID":"prior"}),self.plan),"review")
        with self.assertRaises(ValueError):
            g.classify(dict(BackendState="Running",Self=dict(ID="one",HostName="fixture",Tags=[])),self.plan)
        prefs=dict(ControlURL=server,Hostname="fixture",ShieldsUp=True,RouteAll=False,CorpDNS=False)
        g.settings(prefs,self.plan)
        for field in ("ShieldsUp","CorpDNS","RouteAll","RunSSH","RunWebClient","AdvertiseRoutes"):
            with self.assertRaises(ValueError):g.settings(dict(prefs,**{field:field!="ShieldsUp"}),self.plan)


if __name__ == "__main__":
    unittest.main()

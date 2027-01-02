import runpy
import pathlib
from unittest.mock import patch

w = runpy.run_path("karryam-worker-watch.py")
ref = "ghcr.io/cosmicforgehealthnet/karryam-admin@sha256:" + "a"*64
files = {
    w["CONFIG"]: b"KARRYAM_ADMIN_ENABLED=true\nKARRYAM_BRIDGE_FEED_ENABLED=true",
    w["COMPOSE"]: pathlib.Path("../../infrastructure/product-admin/staging/docker-compose.yml").read_bytes(),
    w["RELEASE"] / "images.env": ("PA_HOST_ROOT=/srv/cosmicforge/staging\nPA_CONFIG_ROOT=/etc/cosmicforge/staging\nKARRYAM_ADMIN_IMAGE="+ref).encode(),
}
containers = [w["APP"], w["PROJECT"]+"-product-integration-core-1", "karrygo-admin-backoffice-service"]
changes = []


def docker(*args):
    if args[0] == "ps":
        return "\n".join(containers)
    if args[0] == "compose":
        changes.append(args)
        return ""
    if args[0] == "network" or ".State.Running" in args[-2]:
        return "true"
    if ".Config.Image" in args[-2]:
        return ref
    if "compose.project" in args[-2]:
        return w["PROJECT"]
    return "a"*40


recover = w["recovery"]
with patch.dict(recover.__globals__, docker=docker, protected=files.get), patch("socket.gethostname",return_value="vmi3171522"), patch("time.sleep"):
    with patch("pathlib.Path.exists",return_value=True):
        assert recover() == "held"
    with patch("pathlib.Path.exists",return_value=False):
        assert recover() == "recovered"
        assert len(changes)==1 and changes[0][-2:] == ("--no-deps","karryam-admin-worker")
        containers.append(w["WORKER"])
        assert recover()=="unchanged"
        containers.pop()
        files[w["COMPOSE"]]=b"changed"
        try:
            recover()
        except RuntimeError:
            pass
        else:
            raise AssertionError("unapproved compose accepted")
        files[w["CONFIG"]]=b"KARRYAM_ADMIN_ENABLED=true\nKARRYAM_BRIDGE_FEED_ENABLED=false"
        assert recover()=="disabled"
        assert len(changes)==1

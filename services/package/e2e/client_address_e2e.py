"""Client address behind the generated system's proxy (real nginx, real backend, real HTTP).

Why it matters: failed sign-ins are counted per account name and client address. If the backend saw the proxy as
the client, every user would share one count and anyone could shut a named account out with five wrong passwords.
If it believed an address the client sent, anyone could move the failures to somebody else's address or escape the
count altogether. This check holds the deployment to: the address is the one the proxy saw, and nothing else.

Needs a running system whose sign-in throttle is on, counts by address and counts unknown accounts (the settings of
docs/thesis-case/form-analysis-install-settings.example.json), reachable under two URLs through which the proxy sees
two different client addresses. On the Docker host itself http://127.0.0.1:<port> (seen as the gateway of the edge
network, <EDGE_NETWORK_PREFIX>.1) and http://<the host's own LAN address>:<port> (seen as that address) are two.

Usage: python3 client_address_e2e.py <url-a> <url-b> <address-a-as-the-proxy-sees-it> <username> <password-file> [max-failures]
The account must be able to sign in; it is blocked on <url-a> afterwards until the throttle window has passed, so
run it again only after that. Standard library only. All names made up here are random and belong to no account.
"""
import json
import secrets
import sys
import urllib.error
import urllib.request

results = []


def check(name, ok, detail=""):
    results.append(bool(ok))
    print(("PASS  " if ok else "FAIL  ") + name + ("" if ok else "  :: " + str(detail)[:300]), flush=True)


def login(base, username, password, forwarded=None):
    headers = {"Content-Type": "application/json"}
    if forwarded:
        headers["X-Forwarded-For"] = forwarded
    request = urllib.request.Request(base + "/api/auth/login", method="POST", headers=headers,
                                     data=json.dumps({"username": username, "password": password}).encode())
    try:
        return urllib.request.urlopen(request, timeout=30).status
    except urllib.error.HTTPError as error:
        return error.code


def main(url_a, url_b, seen_a, username, password_file, limit="5"):
    limit = int(limit)
    with open(password_file, encoding="utf-8") as stream:
        password = stream.read().strip()
    wrong = "wrong-" + secrets.token_hex(8)

    before = (login(url_a, username, password), login(url_b, username, password))
    check("the account signs in through both addresses before the check", before == (200, 200), before)
    if before != (200, 200):
        return

    # T1 and T4 of the reproduction inventory, through the proxy.
    codes = [login(url_a, username, wrong) for _ in range(limit)]
    check("%d wrong passwords from address A are each refused with 401" % limit, codes == [401] * limit, codes)
    for name, url, expected in (("the next attempt from address A is throttled although the password is right (T1)", url_a, 429),
                                ("the same account signs in from address B: each client address has its own count (T4)", url_b, 200),
                                ("address A is still throttled after the sign-in from address B", url_a, 429)):
        code = login(url, username, password)
        check(name, code == expected, code)

    # A header the client sends is dropped by the proxy.
    code = login(url_a, username, password, forwarded="203.0.113.9")
    check("address A cannot leave its count by sending X-Forwarded-For", code == 429, code)
    name = "nobody-" + secrets.token_hex(6)
    codes = [login(url_b, name, wrong, forwarded="198.51.100.%d" % (n + 1)) for n in range(limit)]
    escaped = login(url_b, name, wrong, forwarded="198.51.100.200")
    check("failures sent with a different X-Forwarded-For each time are counted together",
          codes == [401] * limit and escaped == 429, (codes, escaped))
    name = "nobody-" + secrets.token_hex(6)
    codes = [login(url_b, name, wrong, forwarded=seen_a) for _ in range(limit)]
    victim, sender = login(url_a, name, wrong), login(url_b, name, wrong)
    check("failures sent from address B under the address of A are not counted against A",
          codes == [401] * limit and victim == 401, (codes, victim))
    check("they are counted against address B, which sent them", sender == 429, sender)


if __name__ == "__main__":
    if len(sys.argv) not in (6, 7):
        print(__doc__, file=sys.stderr)
        sys.exit(2)
    main(*sys.argv[1:])
    print("%d of %d passed" % (sum(results), len(results)))
    sys.exit(0 if all(results) else 1)

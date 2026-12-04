# Continuous deployment

A push to `master` that passes CI makes the `deploy` job of `.github/workflows/main.yml`
send a signed request to `https://brainspell.pasteur.fr/hooks/redeploy-brainspell`.
Apache forwards it to [webhook](https://github.com/adnanh/webhook), which checks the
signature and runs `redeploy.sh` with the commit that passed.

The job does nothing until the repository secrets exist. A green job means the request was
accepted, **not** that the deploy succeeded: check the webhook log.

## Server setup (once)

1. Check what is there: `which webhook; webhook -version; pm2 list; git --version; which flock`.
   The steps assume that user `rto` owns the checkout and runs `brainspell-parse` in pm2.
2. `git -C /var/www/html/brainspell2 status` must show no local changes, on `master`.
3. Install the script outside the web root (copy it again when it changes):

       install -m 700 deploy/redeploy.sh /home/rto/webhook-scripts/redeploy-brainspell.sh

4. Copy `hooks.json.example` to `/home/rto/webhook-scripts/hooks.json` (mode 600) and put in a
   new secret (`openssl rand -hex 32`). If a `hooks.json` exists, add the entry to it.
5. Run webhook as a service of user `rto`, on localhost only:

       webhook -hooks /home/rto/webhook-scripts/hooks.json -ip 127.0.0.1 -port 9000 -verbose

   Its `PATH` must contain `git`, `npm` and `pm2`, and `HOME` must be `/home/rto`.
6. In the `brainspell.pasteur.fr` vhost, before the other proxy rules:

       ProxyPass        /hooks/ http://127.0.0.1:9000/hooks/
       ProxyPassReverse /hooks/ http://127.0.0.1:9000/hooks/

7. In GitHub (Settings, Secrets and variables, Actions) add `WEBHOOK_URL`
   (the address above) and `WEBHOOK_SECRET`.

The server must be reachable from GitHub's runners, i.e. from outside the Institut.

## By hand

    /home/rto/webhook-scripts/redeploy-brainspell.sh <full commit sha>

Database steps (`apply-schema.js`, imports, repairs) are never automatic.

Rollback: `git revert` and push. To go back at once on the server, `git checkout <sha>` and
`pm2 restart brainspell-parse`; return to `master` before the next deploy.

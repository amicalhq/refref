# @refrefhq/better-auth

## 0.1.1

### Patch Changes

- The server-set `refref_handle` cookie now uses the registrable domain of the Better Auth base URL by default (`app.example.com` gives `example.com`), so all subdomains of that domain share it, as with the default of the landing script. Before, the cookie had no `Domain` and stayed on one host. Set `cookieDomain` to use a different domain.

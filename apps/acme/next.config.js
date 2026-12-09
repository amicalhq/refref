/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  experimental: { useTypeScriptCli: false },
  // `next dev` would otherwise write an agent rules file into this app.
  agentRules: false,
  // The store has no home page: the root opens the signup page.
  redirects: () =>
    Promise.resolve([
      { source: "/", destination: "/signup", permanent: false },
    ]),
};

module.exports = nextConfig;

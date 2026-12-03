const fs = require("node:fs"),
  http = require("node:http"),
  path = require("node:path");
const dir = process.argv[4],
  p = (name) => path.join(dir, "core", name);
if (process.argv[2] === "status") {
  const db = new (require("node:sqlite").DatabaseSync)(path.join(dir, "yuanheng-switch.db"));
  db.exec(
    "CREATE TABLE settings(key PRIMARY KEY,value); CREATE TABLE proxy_config(listen_address,listen_port); CREATE TABLE providers(id,app_type,name,category,settings_config,meta,notes,is_current,PRIMARY KEY(id,app_type))",
  );
  db.close();
} else {
  let policy = { mode: "auto", fixedRouteId: "primary" },
    revision = 3;
  const server = http.createServer(async (req, res) => {
    if (req.headers.authorization !== "Bearer test-admin") {
      res.writeHead(403).end();
      return;
    }
    const action = req.url.split("/").at(-1);
    if (action === "policy") {
      let data = "";
      for await (const chunk of req) data += chunk;
      const v = JSON.parse(data);
      if (v.revision !== revision) {
        res.writeHead(409).end();
        return;
      }
      policy = v.policy;
      revision++;
    }
    const info =
      action === "info"
        ? { pid: process.pid, configDir: dir }
        : { selectedRouteId: policy.fixedRouteId, policy, revision };
    res.end(JSON.stringify(info));
  });
  server.listen(0, "127.0.0.1", () => {
    fs.mkdirSync(path.join(dir, "core"), { recursive: true });
    fs.writeFileSync(p("admin.token"), "test-admin");
    fs.writeFileSync(
      p("runtime.json"),
      JSON.stringify({ pid: process.pid, address: "127.0.0.1", port: server.address().port }),
    );
  });
}

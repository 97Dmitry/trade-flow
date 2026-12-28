import assert from "node:assert/strict";
import { parse, parseAllDocuments } from "yaml";
import { render, profiles } from "../scripts/render.mjs";
import { run } from "../scripts/local.mjs";

function scenario(jobs, worker) {
  const down = worker === 0;
  const alertname = down ? "TradeFlowScrapeDown" : "TradeFlowRoleMissing";
  const alerts =
    worker === 1
      ? []
      : [
          {
            exp_labels: { severity: "warning", job: "worker", ...(down ? { instance: "p" } : {}) },
            exp_annotations: {
              summary: down
                ? "Не удаётся прочитать метрики процесса"
                : "Нет целей обязательной роли",
            },
          },
        ];

  return {
    interval: "10s",
    input_series: jobs
      .filter((job) => job !== "worker" || worker !== null)
      .map((job) => ({
        series: `up{job="${job}",instance="p"}`,
        values: job === "worker" && down ? "0+0x12" : "1+0x12",
      })),
    alert_rule_test: [
      { eval_time: down ? "20s" : "80s", alertname, exp_alerts: [] },
      { eval_time: "100s", alertname, exp_alerts: alerts },
      {
        eval_time: "100s",
        alertname: down ? "TradeFlowRoleMissing" : "TradeFlowScrapeDown",
        exp_alerts: [],
      },
    ],
  };
}

export function promtool() {
  for (const profile of profiles) {
    const resources = parseAllDocuments(render("tradeflow", { profile, observability: true })).map(
      (doc) => doc.toJS(),
    );
    const data = resources.find(
      (r) => r?.kind === "ConfigMap" && r.metadata.name === "telemetry",
    ).data;
    const image = resources.find(
      (r) => r?.kind === "Deployment" && r.metadata.name === "prometheus",
    ).spec.template.spec.containers[0].image;
    const config = parse(data["prometheus.yml"]);
    const jobs = config.scrape_configs.map((job) => job.job_name);

    assert.equal(image, "prom/prometheus:v3.5.0");
    assert(jobs.includes("worker"));
    const test = {
      rule_files: ["alerts.yml"],
      evaluation_interval: config.global.evaluation_interval,
      tests: [1, 0, null].map((worker) => scenario(jobs, worker)),
    };

    run(
      "docker",
      [
        "run",
        "--rm",
        "--read-only",
        "--network",
        "none",
        "--cap-drop=ALL",
        "--tmpfs",
        "/tmp",
        "-i",
        "--entrypoint",
        "/bin/sh",
        image,
        "-ec",
        `cd /tmp
      echo '${Buffer.from(data["alerts.yml"]).toString("base64")}' | base64 -d > alerts.yml
      cat > test.yml
      promtool check rules alerts.yml
      promtool test rules test.yml`,
      ],
      { input: JSON.stringify(test) },
    );
    console.log(`${profile}: ${image}, promtool check rules + test rules (1, 0, absent)`);
  }

  console.log("TF-CHECK deploy/tests/promtool.mjs#promtool");
}

if (import.meta.main) promtool();

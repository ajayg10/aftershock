export const page = {
  reduced: matchMedia("(prefers-reduced-motion: reduce)").matches,
  dragging: false
};

export const repoUrl = "https://github.com/ajayg10/aftershock";

export const services = [
  { name: "api-gateway", x: 41, y: 46, tilt: -5, front: true },
  { name: "chaos-proxy", x: 56, y: 9, tilt: 4, front: false },
  { name: "user-service", x: 70, y: 50, tilt: 3, front: true },
  { name: "order-service", x: 86, y: 34, tilt: 8, front: true },
  { name: "postgres", x: 21, y: 8, tilt: -7, front: false }
];

export const agents = [
  {
    name: "mission controller",
    photo: "order-service",
    does: "Sets the budget and the time left."
  },
  {
    name: "scenario planner",
    photo: "api-gateway",
    does: "Picks a safe experiment that hasn't been run."
  },
  { name: "chaos operator", photo: "chaos-proxy", does: "Injects the fault." },
  { name: "observability agent", photo: "db-unavailable", does: "Compares it with the baseline." },
  { name: "incident commander", photo: "user-service", does: "Separates findings from guesses." },
  {
    name: "recovery engineer",
    photo: "service-restart",
    does: "Hands the fix to Tirion, when one is needed."
  },
  {
    name: "verification agent",
    photo: "postgres",
    does: "Runs the tests, the SonarQube gate and the same fault again."
  },
  { name: "morning reporter", photo: "morning", does: "Writes it up." }
];

export const faults = [
  { id: "db-unavailable", does: "Postgres stops answering." },
  { id: "api-latency", does: "Responses slow down." },
  { id: "network-jitter", does: "Some requests fail at random." },
  { id: "service-restart", does: "A container goes away and comes back." },
  { id: "resource-pressure", does: "CPU and memory run short." },
  { id: "sequential-chain", does: "One fault leads to the next." }
];

export const rawLog =
  "experiment_finished user-service api-latency COMPLETED errorRate 0 recoveryTimeMs 1357 checkpoint_persisted superstep 3 incident_diagnosed severity low actionRequired false";

export const report = {
  id: "nightshift-36a6eb5b",
  service: "user-service",
  fault: "api-latency",
  headline: "user-service slowed down, recovered in 1.4 seconds, and lost no data.",
  errorRate: "0%",
  recovery: "1,357 ms",
  replay: "1,587 ms",
  severity: "Low",
  fix: "No fix needed",
  data: "Intact",
  tests: "Passed",
  gate: "ERROR",
  result: "Not verified"
};

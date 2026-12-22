import { repoUrl, report } from "../content";
import { Photo } from "../Photo";

const facts = [
  ["Service", report.service],
  ["Fault", report.fault],
  ["Error rate", report.errorRate],
  ["Recovery", report.recovery],
  ["Recovery on the replay", report.replay],
  ["Severity", report.severity],
  ["Action", report.fix],
  ["Data", report.data],
  ["Tests", report.tests]
];

export function Morning() {
  return (
    <section className="morning">
      <div className="sticky top-0 h-screen px-[4vw]">
        <h2 className="giant" style={{ "--len": 6.8 }}>
          morning
        </h2>
      </div>
      <article className="edition">
        <header>
          <h3>Morning Report</h3>
          <p>
            <span>{report.id}</span>
            <span>07:00 edition</span>
          </p>
        </header>
        <p className="serif col-span-full">{report.headline}</p>
        <Photo name="morning" className="min-h-72 md:col-span-2" />
        <dl>
          {facts.map(([term, value]) => (
            <div key={term}>
              <dt>{term}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        <div className="gate">
          <p className="serif">
            SonarQube gate: {report.gate}.
            <br />
            <em>{report.result}.</em>
          </p>
          <p className="body">
            The tests passed and the data stayed intact. The quality gate did not pass, so this run
            is not called verified.
          </p>
        </div>
        <p className="body md:col-span-2">
          Every run is a dry run by default, on an isolated Docker network. Each fault has a
          120-second limit, automatic rollback and a kill switch.
        </p>
        <div className="flex flex-wrap items-center gap-6">
          <a href="/app" className="btn solid">
            Open control room
          </a>
          <a href={repoUrl} className="link">
            GitHub
          </a>
        </div>
        <footer className="col-span-full">Built with Tirion, Omega and SonarQube Cloud.</footer>
      </article>
    </section>
  );
}

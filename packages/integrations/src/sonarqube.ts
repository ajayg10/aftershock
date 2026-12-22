import { scan } from "@sonar/scan";
import type { AppConfig, SonarQualityGateReport } from "@aftershock/shared";

interface QualityGateApiResponse {
  projectStatus?: {
    status?: "OK" | "ERROR" | "WARN" | "NONE";
    conditions?: Array<{
      metricKey: string;
      status: string;
      actualValue?: string;
      errorThreshold?: string;
    }>;
  };
}

interface IssuesSearchApiResponse {
  total?: number;
  issues?: Array<{
    key: string;
    type: string;
    severity: string;
    message: string;
    component: string;
    line?: number;
  }>;
}

export class SonarQubeClient {
  constructor(private readonly config: AppConfig) {}

  isConfigured(): boolean {
    return Boolean(this.config.SONAR_TOKEN && this.config.SONAR_ORGANIZATION);
  }

  private assertConfigured(): { token: string; organization: string } {
    if (!this.config.SONAR_TOKEN || !this.config.SONAR_ORGANIZATION) {
      throw new Error(
        "SonarQube Cloud is not configured. Set SONAR_TOKEN and SONAR_ORGANIZATION in .env."
      );
    }
    return {
      token: this.config.SONAR_TOKEN,
      organization: this.config.SONAR_ORGANIZATION
    };
  }

  private authHeader(token: string): string {
    return `Basic ${Buffer.from(`${token}:`).toString("base64")}`;
  }

  async runScan(projectBaseDir: string): Promise<void> {
    const { token, organization } = this.assertConfigured();
    await scan({
      serverUrl: this.config.SONAR_HOST_URL,
      token,
      options: {
        "sonar.organization": organization,
        "sonar.projectKey": this.config.SONAR_PROJECT_KEY,
        "sonar.projectBaseDir": projectBaseDir,
        "sonar.branch.name": this.config.SONAR_BRANCH,
        ...(process.platform === "win32"
          ? { "sonar.scm.disabled": "true", "sonar.scm.exclusions.disabled": "true" }
          : {})
      }
    });
  }

  async getQualityGateReport(branch = this.config.SONAR_BRANCH): Promise<SonarQualityGateReport> {
    const { token } = this.assertConfigured();
    const baseUrl = this.config.SONAR_HOST_URL.replace(/\/$/, "");
    const headers = { Authorization: this.authHeader(token), Accept: "application/json" };

    const qgUrl = new URL(`${baseUrl}/api/qualitygates/project_status`);
    qgUrl.searchParams.set("projectKey", this.config.SONAR_PROJECT_KEY);
    if (branch) qgUrl.searchParams.set("branch", branch);

    const issuesUrl = new URL(`${baseUrl}/api/issues/search`);
    issuesUrl.searchParams.set("componentKeys", this.config.SONAR_PROJECT_KEY);
    issuesUrl.searchParams.set("resolved", "false");
    issuesUrl.searchParams.set("ps", "100");
    if (branch) issuesUrl.searchParams.set("branch", branch);

    const [qgRes, issuesRes] = await Promise.all([
      fetch(qgUrl, { headers }),
      fetch(issuesUrl, { headers })
    ]);

    if (!qgRes.ok) {
      throw new Error(
        `SonarQube quality gate query failed (${qgRes.status}): ${await qgRes.text()}`
      );
    }
    if (!issuesRes.ok) {
      throw new Error(
        `SonarQube issues query failed (${issuesRes.status}): ${await issuesRes.text()}`
      );
    }

    const qgBody = (await qgRes.json()) as QualityGateApiResponse;
    const issuesBody = (await issuesRes.json()) as IssuesSearchApiResponse;
    const issues = issuesBody.issues ?? [];

    return {
      projectKey: this.config.SONAR_PROJECT_KEY,
      branch,
      status: qgBody.projectStatus?.status ?? "NONE",
      conditions: qgBody.projectStatus?.conditions ?? [],
      openIssuesCount: issuesBody.total ?? issues.length,
      bugsCount: issues.filter((i) => i.type === "BUG").length,
      vulnerabilitiesCount: issues.filter((i) => i.type === "VULNERABILITY").length,
      codeSmellsCount: issues.filter((i) => i.type === "CODE_SMELL").length,
      fetchedAt: new Date().toISOString()
    };
  }
}

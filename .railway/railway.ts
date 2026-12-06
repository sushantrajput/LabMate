import { defineRailway, github, project, service } from "railway/iac";

export default defineRailway(() => {
  const backend = service("LabMate Backend", {
    source: github("sushantrajput/LabMate", {
      branch: "main",
      rootDirectory: "server",
    }),
    start: "npm start",
    healthcheck: "/health",
    healthcheckTimeout: 120,
  });

  return project("LabMate", {
    resources: [backend],
  });
});

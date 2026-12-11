import { validateDeploymentEnvironment } from './deploymentEnvironment.mjs';

const result = validateDeploymentEnvironment(process.env);
if (!result.ok) {
  console.error(result.message);
  process.exitCode = 1;
} else if (result.mode === 'lab') {
  console.log('Deployment environment verified: isolated laboratory Firebase project.');
}

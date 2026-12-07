// Settings for the optional clasp deploy scripts (see docs/development.md).
//
// Copy this file to env.js in the same folder and fill in your own IDs:
//   cp apps-script/example.env.js apps-script/env.js
//
// env.js is in .gitignore. Never commit it: the deployment ID is part of
// your web app link (https://script.google.com/macros/s/<deploymentId>/exec).
//
// scriptId:     Apps Script editor → Project Settings (gear) → IDs → Script ID
// deploymentId: Deploy → Manage deployments → your web app → Deployment ID

module.exports = {
  // Script bound to the test copy of the sheet
  test: {
    scriptId: '',
    deploymentId: '',
  },
  // Script bound to the real inventory sheet
  prod: {
    scriptId: '',
    deploymentId: '',
  },
};

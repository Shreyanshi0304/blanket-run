// Stops early, with a clear message, if this computer's Node.js is too old.
const major = Number(process.versions.node.split('.')[0]);
if (major < 18) {
  console.error(
    `\nBlanket Run needs Node.js 18 or newer (22 LTS recommended). This computer has ${process.version}.\n` +
      'Install the LTS version from https://nodejs.org, close this terminal, open a new one, and run the command again.\n'
  );
  process.exit(1);
}

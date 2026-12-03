// Historical build commands must not stamp, download, package or deploy.
console.error("Inherited build command is disabled in erafield. Use the independent private preparation path.");
process.exitCode = 1;

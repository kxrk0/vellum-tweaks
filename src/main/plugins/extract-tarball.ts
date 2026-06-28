/** Extract a .tar.gz file into destDir using the `tar` npm package. */
export async function extractTarball(tarballPath: string, destDir: string): Promise<void> {
  try {
    // Types provided by src/main/plugins/vendor.d.ts (tar v6 has no bundled types).
    const tar = await import('tar');
    await (tar.x ?? tar.extract)({ file: tarballPath, cwd: destDir });
  } catch (err) {
    throw new Error(
      'Tarball extraction requires the `tar` npm package. ' +
        'Original: ' +
        (err instanceof Error ? err.message : String(err))
    );
  }
}

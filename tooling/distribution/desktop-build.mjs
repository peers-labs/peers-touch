import { DistributionError } from './flavors.mjs';

export function isDevelopmentDesktopPackage(manifest) {
  return manifest.product === 'desktop' && manifest.flavor === 'dev';
}

export function desktopDevelopmentTauriConfig(command) {
  if (typeof command !== 'string' || !command.endsWith('&& pnpm build')) {
    throw new DistributionError(
      'desktop_build_command_invalid',
      'Desktop development builds require the committed beforeBuildCommand to end with && pnpm build',
    );
  }
  return {
    build: { beforeBuildCommand: `${command} --mode development` },
    // Local development packages are not updater feed sources.
    bundle: { createUpdaterArtifacts: false },
  };
}

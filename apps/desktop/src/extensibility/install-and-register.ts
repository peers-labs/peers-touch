/**
 * Install → enable → Station-bootstrap orchestration (UEA C2/C4/C6).
 *
 * The kernel deliberately lands every install in `installed` (never implicitly
 * enabled) and keeps networking out of the install path. This coordinator is
 * the explicit product seam that, after a successful install, enables the
 * record and — only when the owner opts in — projects it to the active Station
 * through the session-JWT Host bootstrap route.
 *
 * It depends on a narrow structural API so the chain is unit-testable without
 * Tauri; production passes {@link extensibilityApi}.
 */
import type { InstallPluginInput, InstalledRecord, RegistrationAck } from './api';

export interface InstallOrchestratorApi {
  install(input: InstallPluginInput): Promise<InstalledRecord>;
  setState(id: string, state: 'installed' | 'enabled' | 'disabled'): Promise<InstalledRecord>;
  registerHostForActiveSession(input: {
    pluginId: string;
    consent?: boolean;
    enabled?: boolean;
    capabilities?: Record<string, boolean>;
  }): Promise<RegistrationAck>;
}

export interface InstallAndRegisterOptions {
  /**
   * Owner consent to project the install to the active Station and to mint
   * delegated gateway tokens. The UI must make this an explicit choice; it is
   * never implied by installing.
   */
  registerToStation: boolean;
  /** Per-capability grants forwarded to the Station policy. */
  capabilities?: Record<string, boolean>;
}

export interface InstallAndRegisterResult {
  record: InstalledRecord;
  /** True only when the Station bootstrap registration was acknowledged. */
  registered: boolean;
  registration?: RegistrationAck;
  /**
   * Set when install succeeded but the optional Station step failed. The
   * install itself is still valid and the caller can retry registration.
   */
  registrationError?: string;
}

export class InstallInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InstallInputError';
  }
}

/** Validate the locator before touching the kernel (fail fast, no side effects). */
export function validateInstallInput(input: InstallPluginInput): void {
  if (!input || typeof input.locator !== 'string' || input.locator.trim().length === 0) {
    throw new InstallInputError('a source locator is required');
  }
  if (input.kind !== 'local' && input.kind !== 'git') {
    throw new InstallInputError('kind must be "local" or "git"');
  }
}

/**
 * Run the chain. Station registration is best-effort relative to the install:
 * a registration failure is reported on the result rather than discarding the
 * already-materialised install, so the user can retry from the installed list.
 */
export async function installAndRegister(
  api: InstallOrchestratorApi,
  input: InstallPluginInput,
  options: InstallAndRegisterOptions,
): Promise<InstallAndRegisterResult> {
  validateInstallInput(input);

  const record = await api.install(input);

  if (!options.registerToStation) {
    return { record, registered: false };
  }

  try {
    // Install lands in `installed`; enabling is required for Issue to mint.
    if (record.state !== 'enabled') {
      await api.setState(record.id, 'enabled');
    }
    const registration = await api.registerHostForActiveSession({
      pluginId: record.id,
      consent: true,
      enabled: true,
      capabilities: options.capabilities,
    });
    return { record, registered: registration.allowed === true, registration };
  } catch (cause) {
    return {
      record,
      registered: false,
      registrationError: cause instanceof Error ? cause.message : String(cause),
    };
  }
}

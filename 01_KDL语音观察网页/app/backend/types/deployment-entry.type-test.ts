import type { deploymentConfiguration, loadDeploymentCertificate } from '../../config/deployment.mjs';
import type { startProduction } from '../../scripts/start-m024-production.mjs';
import type { startDeployment } from '../../scripts/start-m023-deployment.mjs';
import type { validateManifest } from '../../scripts/files.mjs';
import type { DeploymentConfiguration, PublicBuildManifest } from './deployment-entry.ts';

type Assert<T extends true> = T;
type IsAny<T> = 0 extends (1 & T) ? true : false;
export type ConfigurationMatchesPort = Assert<ReturnType<typeof deploymentConfiguration> extends DeploymentConfiguration ? true : false>;
export type ManifestIsTyped = Assert<IsAny<ReturnType<typeof validateManifest>> extends false ? true : false>;
export type ManifestMatchesPort = Assert<ReturnType<typeof validateManifest> extends PublicBuildManifest ? true : false>;
export type ProductionResultIsTyped = Assert<IsAny<Awaited<ReturnType<typeof startProduction>>> extends false ? true : false>;
export type RehearsalResultIsTyped = Assert<IsAny<Awaited<ReturnType<typeof startDeployment>>> extends false ? true : false>;
export type RawManifestInput = Assert<unknown extends Parameters<typeof validateManifest>[0] ? true : false>;
export type PrivateKeyIsBytes = Assert<Awaited<ReturnType<typeof loadDeploymentCertificate>>['key'] extends Buffer ? true : false>;
// @ts-expect-error A certificate key cannot be replaced with a numeric identifier.
export type IdCannotBeKey = Assert<number extends Awaited<ReturnType<typeof loadDeploymentCertificate>>['key'] ? true : false>;
// @ts-expect-error Private state paths are required even for check-only startup.
export type PartialConfiguration = Assert<{origin: string} extends Parameters<typeof loadDeploymentCertificate>[0] ? true : false>;
// @ts-expect-error A string is not the existing boolean check-only switch.
export type TextCheckFlag = Assert<'yes' extends NonNullable<Parameters<typeof startProduction>[1]>['check'] ? true : false>;
// @ts-expect-error The legacy manifest validator does not validate optional metadata.
export type UncheckedMetadataIsUnknown = Assert<PublicBuildManifest['frontendSha256'] extends string ? true : false>;

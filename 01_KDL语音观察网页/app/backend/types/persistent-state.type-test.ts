import type { openMembers, changeMember } from '../m025-members.mjs';
import type { openM014Authorization } from '../m014-authorization.mjs';
import type { openM020Authorization } from '../m020-authorization.mjs';
import type { openM021UnlimitedAuthorization } from '../m021-unlimited-authorization.mjs';
import type { openM024Authorization } from '../m024-authorization.mjs';
import type { openM027ServiceAuthorization } from '../m027-service-authorization.mjs';
import type { createCollectionSnapshot, restoreCollectionSnapshot, verifyCollectionSnapshot } from '../collection-recovery.mjs';
import type { MembersPort, AuthorizationPort } from './persistent-state.ts';

type Assert<T extends true> = T;
type Assignable<From, To> = [From] extends [To] ? true : false;
type IsAny<T> = 0 extends (1 & T) ? true : false;
type Members = ReturnType<typeof openMembers>;
type Authorizations = ReturnType<typeof openM014Authorization> | ReturnType<typeof openM020Authorization>
  | ReturnType<typeof openM021UnlimitedAuthorization> | ReturnType<typeof openM024Authorization>
  | ReturnType<typeof openM027ServiceAuthorization>;
export type PrivateMemberPortMatches = Assert<Assignable<Members, MembersPort>>;
export type TokensRemainUnknown = Assert<Assignable<unknown, Parameters<Members['authenticate']>[0]>>;
export type AuthenticationReturnIsTyped = Assert<IsAny<ReturnType<Members['authenticate']>> extends false ? true : false>;
export type AuthorizationPortsMatch = Assert<Assignable<Authorizations, AuthorizationPort>>;
export type RemainingIsNumeric = Assert<Assignable<ReturnType<Authorizations['remaining']>, number>>;
export type RecoveryReturnsVerified = Assert<Assignable<ReturnType<typeof verifyCollectionSnapshot>['verified'], boolean>>;
export type RestoreAddsReceipt = Assert<Assignable<ReturnType<typeof restoreCollectionSnapshot>, ReturnType<typeof createCollectionSnapshot>>>;

// @ts-expect-error Account listings never expose a credential hash.
export type HashIsPrivate = ReturnType<Members['list']>[number]['hash'];
// @ts-expect-error Creating a member can return no token when the action revokes it.
export type RevocationIsNotToken = Assert<Assignable<ReturnType<typeof changeMember>['token'], string>>;
// @ts-expect-error Recovery is restricted to an explicit boolean closed-state confirmation.
export type ClosedStateIsNotText = Assert<Assignable<'yes', NonNullable<Parameters<typeof createCollectionSnapshot>[0]>['closed']>>;
// @ts-expect-error Metadata required for dispatch is not raw text from a browser.
export type TextIsNotDispatchMetadata = Assert<Assignable<string, Parameters<AuthorizationPort['allow']>[1]>>;

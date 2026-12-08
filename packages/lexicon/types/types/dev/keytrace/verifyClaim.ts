/**
 * GENERATED CODE - DO NOT MODIFY
 */
import { HeadersMap, XRPCError } from '@atproto/xrpc'
import { type ValidationResult, BlobRef } from '@atproto/lexicon'
import { CID } from 'multiformats/cid'
import { validate as _validate } from '../../../lexicons'
import { type $Typed, is$typed as _is$typed, type OmitKey } from '../../../util'

const is$typed = _is$typed,
  validate = _validate
const id = 'dev.keytrace.verifyClaim'

export type QueryParams = {}

export interface InputSchema {
  /** The DID of the account making the claim. Must be a did:plc or did:web. */
  did: string
  /** Where the proof lives (e.g., for github: https://gist.github.com/username/id, dns:example.com). Mirrors dev.keytrace.claim#claimUri. */
  claimUri: string
}

export interface OutputSchema {
  /** A complete dev.keytrace.claim record, ready to pass to com.atproto.repo.createRecord. Changing type, claimUri or a signed identity field invalidates the signatures; adding a comment does not. */
  record: { [_ in string]: unknown }
}

export interface CallOptions {
  signal?: AbortSignal
  headers?: HeadersMap
  qp?: QueryParams
  encoding?: 'application/json'
}

export interface Response {
  success: boolean
  headers: HeadersMap
  data: OutputSchema
}

export class UnsupportedClaimUriError extends XRPCError {
  constructor(src: XRPCError) {
    super(src.status, src.error, src.message, src.headers, { cause: src })
  }
}

export class VerificationFailedError extends XRPCError {
  constructor(src: XRPCError) {
    super(src.status, src.error, src.message, src.headers, { cause: src })
  }
}

export function toKnownErr(e: any) {
  if (e instanceof XRPCError) {
    if (e.error === 'UnsupportedClaimUri')
      return new UnsupportedClaimUriError(e)
    if (e.error === 'VerificationFailed') return new VerificationFailedError(e)
  }

  return e
}

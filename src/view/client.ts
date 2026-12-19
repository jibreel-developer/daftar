import { Cause, Context, Effect, Exit, Layer, ManagedRuntime } from "effect";
import type { RpcClient, RpcClientError } from "effect/rpc";
import { Electroview } from "electrobun/view";
import { type Api, clientProtocol, makeBridge, makeClient } from "../api.ts";

type Client = RpcClient.FromGroup<typeof Api, RpcClientError.RpcClientError>;
const Client = Context.Service<Client>("daftar/Client");

const bridge = makeBridge();
new Electroview({ rpc: bridge.rpc });
const runtime = ManagedRuntime.make(
  Layer.effect(Client)(makeClient).pipe(Layer.provide(clientProtocol(bridge))),
);

/** Calls the engine and waits as long as it takes: for calls that wait for the user. */
export const wait = <A, E>(use: (client: Client) => Effect.Effect<A, E>) =>
  runtime.runPromiseExit(Effect.flatMap(Client, use)).then((exit) => {
    if (Exit.isSuccess(exit)) return exit.value;
    throw Cause.hasInterruptsOnly(exit.cause) ? quitting : Cause.squash(exit.cause);
  });
/** What a call ends with when the engine stopped it: it shuts down only when the app quits. */
export const quitting = new Error("Daftar is quitting.");
/** Calls the engine. Gives up after 10 s, which is longer than SQLite's 5 s busy wait. */
export const call = <A, E>(use: (client: Client) => Effect.Effect<A, E>) =>
  wait((client) => use(client).pipe(Effect.timeout("10 seconds")));

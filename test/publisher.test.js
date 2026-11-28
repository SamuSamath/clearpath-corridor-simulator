/**
 * FILE: test/publisher.test.js
 * PURPOSE: Verify the kafkajs client options (SSL off for SASL_PLAINTEXT, ACL-prefixed clientId) and producer options (legacy partitioner, retries).
 * CONNECTS TO: src/messaging/KafkaTelemetryPublisher.js, src/config/env.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Partitioners } from 'kafkajs';
import { buildKafkaOptions, KafkaTelemetryPublisher } from '../src/messaging/KafkaTelemetryPublisher.js';
import { loadConfig } from '../src/config/env.js';

const ENV = { KAFKA_BROKER: 'b1:9093', KAFKA_USERNAME: 'u', KAFKA_PASSWORD: 'p', TEAM_PREFIX: 'team' };

describe('buildKafkaOptions', () => {
  it('uses ssl false for SASL_PLAINTEXT and a clientId inside the team prefix', () => {
    const opts = buildKafkaOptions(loadConfig(ENV));
    assert.equal(opts.ssl, false);
    assert.equal(opts.clientId, 'team-corridor-simulator');
    assert.deepEqual(opts.brokers, ['b1:9093']);
    assert.equal(opts.sasl.mechanism, 'scram-sha-256');
  });

  it('passes an SSL options object through when TLS is on', () => {
    const opts = buildKafkaOptions(loadConfig({ ...ENV, KAFKA_SSL: 'true' }));
    assert.deepEqual(opts.ssl, { rejectUnauthorized: false });
  });

  it('gives kafkajs extensible sasl, ssl and brokers even when the config is deeply frozen', () => {
    const config = deepFreeze({
      teamPrefix: 'team',
      kafka: {
        brokers: ['b1:9093'],
        ssl: { rejectUnauthorized: false },
        sasl: { mechanism: 'scram-sha-512', username: 'u', password: 'p' },
      },
    });
    const opts = buildKafkaOptions(config);
    assert.equal(Object.isExtensible(opts.sasl), true);
    assert.equal(Object.isExtensible(opts.ssl), true);
    assert.notEqual(opts.sasl, config.kafka.sasl);
    opts.sasl.authenticationProvider = () => {};
    assert.equal(config.kafka.sasl.authenticationProvider, undefined);
    assert.doesNotThrow(() => opts.brokers.push('b2:9093'));
  });
});

/**
 * Recursively freezes an object graph, so tests can prove the publisher copes with frozen input.
 * @param {object} obj
 * @returns {object}
 */
function deepFreeze(obj) {
  for (const value of Object.values(obj)) {
    if (typeof value === 'object' && value !== null) deepFreeze(value);
  }
  return Object.freeze(obj);
}

describe('KafkaTelemetryPublisher producer options', () => {
  it('sets the legacy partitioner and the 15 retry budget', () => {
    let captured;
    const fakeKafka = {
      producer: (opts) => {
        captured = opts;
        return { connect() {}, disconnect() {}, send() {} };
      },
    };
    new KafkaTelemetryPublisher({ config: loadConfig(ENV), kafka: fakeKafka });
    assert.equal(captured.createPartitioner, Partitioners.LegacyPartitioner);
    assert.equal(captured.retry.retries, 15);
  });
});

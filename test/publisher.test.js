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
});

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

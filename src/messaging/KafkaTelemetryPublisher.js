/**
 * FILE: src/messaging/KafkaTelemetryPublisher.js
 * PURPOSE: Publish ambulance telemetry, road-user state and junction state to the team's Kafka topics.
 * CONNECTS TO: src/config/env.js (config shape), src/simulation/SimulationCoordinator.js (publisher interface), kafkajs
 */
import { Kafka, Partitioners } from 'kafkajs';

const PRODUCER_RETRIES = 15;

/**
 * Builds kafkajs client options from loaded config. The clientId stays inside the team's
 * ACL prefix. Credentials are passed through and never logged.
 * @param {{ teamPrefix: string, kafka: { brokers: string[], ssl: false | object, sasl: object } }} config
 * @returns {{ clientId: string, brokers: string[], ssl: false | object, sasl: object }}
 */
export function buildKafkaOptions(config) {
  // kafkajs writes authenticationProvider onto the sasl object it receives, so it needs fresh,
  // extensible copies: the loaded config is frozen and that write would throw at connect time.
  const { brokers, ssl, sasl } = config.kafka;
  return {
    clientId: `${config.teamPrefix}-corridor-simulator`,
    brokers: [...brokers],
    ssl: typeof ssl === 'object' && ssl !== null ? { ...ssl } : ssl,
    sasl: { ...sasl },
  };
}

/**
 * Builds a Kafka client from loaded config.
 * @param {object} config Output of loadConfig.
 * @returns {Kafka}
 */
function buildKafka(config) {
  return new Kafka(buildKafkaOptions(config));
}

/**
 * Sends one batched producer call for a list. Empty lists send nothing, since an
 * empty batch has no messages to deliver.
 * @param {{ send: Function }} producer
 * @param {string} topic
 * @param {object[]} list
 * @param {(item: object) => string} keyOf Extracts the Kafka partition key from an item.
 * @returns {Promise<void>}
 */
async function sendBatch(producer, topic, list, keyOf) {
  if (list.length === 0) return;
  await producer.send({
    topic,
    messages: list.map((item) => ({ key: keyOf(item), value: JSON.stringify(item) })),
  });
}

/**
 * Producer-only publisher for simulation state. No consumer, no feedback loop.
 * Errors propagate to the caller.
 */
export class KafkaTelemetryPublisher {
  /**
   * @param {{ config: object, kafka?: { producer: Function } }} options
   *   `kafka` is optional: tests inject a fake, production builds the client from `config`.
   */
  constructor({ config, kafka } = {}) {
    const client = kafka ?? buildKafka(config);
    this.producer = client.producer({
      retry: { retries: PRODUCER_RETRIES },
      // Legacy partitioner keeps key-to-partition mapping stable and silences kafkajs v2 warning.
      createPartitioner: Partitioners.LegacyPartitioner,
    });
    this.topics = Object.freeze({
      telemetry: `${config.teamPrefix}.ambulance-telemetry`,
      roadUsers: `${config.teamPrefix}.road-users-state`,
      junctions: `${config.teamPrefix}.junction-state`,
    });
  }

  /**
   * Opens the producer connection.
   * @returns {Promise<void>}
   */
  async connect() {
    await this.producer.connect();
  }

  /**
   * Closes the producer connection.
   * @returns {Promise<void>}
   */
  async disconnect() {
    await this.producer.disconnect();
  }

  /**
   * Publishes one ambulance telemetry payload, keyed by ambulance_id.
   * @param {{ ambulance_id: string }} payload
   * @returns {Promise<void>}
   */
  async publishTelemetry(payload) {
    await this.producer.send({
      topic: this.topics.telemetry,
      messages: [{ key: payload.ambulance_id, value: JSON.stringify(payload) }],
    });
  }

  /**
   * Publishes all road-user states in a single batched send, keyed by user_id.
   * @param {{ user_id: string }[]} list
   * @returns {Promise<void>}
   */
  async publishRoadUsers(list) {
    await sendBatch(this.producer, this.topics.roadUsers, list, (user) => user.user_id);
  }

  /**
   * Publishes all junction states in a single batched send, keyed by junction_id.
   * @param {{ junction_id: string }[]} list
   * @returns {Promise<void>}
   */
  async publishJunctions(list) {
    await sendBatch(this.producer, this.topics.junctions, list, (junction) => junction.junction_id);
  }
}

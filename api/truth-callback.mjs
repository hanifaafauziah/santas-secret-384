import { participantHandler } from './participant.mjs';

export default function truthCallback(req, res) {
  return participantHandler(req, res, 'callback');
}

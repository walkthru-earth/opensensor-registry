import { test } from 'node:test';
import { check } from './both.ts';

test('the desk of development gives a key once, with the switch of its own gateway', () => check('development'));

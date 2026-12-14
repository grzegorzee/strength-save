import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('iOS: przycisk Trening śledzi pasek także kiedy UIKit przesunie go po layoutSubviews', () => {
  const swift = readFileSync('ios/App/App/NativeTabBarPlugin.swift', 'utf8');
  expect(swift).toContain('host.insertSubview(button, aboveSubview: self)');
  expect(swift).toContain('button.centerYAnchor.constraint(equalTo: topAnchor)');
  expect(swift).toContain('button.centerXAnchor.constraint(equalTo: leftAnchor)');
  expect(swift).not.toContain('button.center = convert(');
  expect(swift).toContain('actionArea.contains(point)');
});

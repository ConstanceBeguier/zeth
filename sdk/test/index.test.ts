import { expect } from "chai";

import * as sdk from "../src/index.ts";

describe("@zeth/sdk", function () {
  it("Should load", function () {
    // The SDK exports nothing yet: modules are added step by step
    expect(Object.keys(sdk)).to.deep.equal([]);
  });
});

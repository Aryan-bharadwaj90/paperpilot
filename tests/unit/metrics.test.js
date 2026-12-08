const {
    calculateHitAtK,
    calculateRR,
    calculatePrecisionAtK,
    calculateRecallAtK,
    calculateAverage,
    calculateP95
} = require("../../evaluation/metric");

describe("Retrieval evaluation metrics", () => {

    const retrieved = [3, 5, 1, 2, 0, 4];
    const relevant = [1, 2];

    test("Hit@1 should be zero", () => {

        expect(
            calculateHitAtK(retrieved, relevant, 1)
        ).toBe(0);

    });

    test("Hit@3 should be one", () => {

        expect(
            calculateHitAtK(retrieved, relevant, 3)
        ).toBe(1);

    });

    test("Reciprocal rank should be 1/3", () => {

        expect(
            calculateRR(retrieved, relevant)
        ).toBeCloseTo(1 / 3);

    });

    test("Precision@5 should be 0.4", () => {

        expect(
            calculatePrecisionAtK(
                retrieved, relevant, 5
            )
        ).toBeCloseTo(0.4);

    });

    test("Recall@5 should be one", () => {

        expect(
            calculateRecallAtK(
                retrieved, relevant, 5
            )
        ).toBe(1);

    });

    test("Average should be 200", () => {

        expect(
            calculateAverage([100, 200, 300])
        ).toBe(200);

    });

    test("P95 should be 300", () => {

        expect(
            calculateP95([100, 200, 300])
        ).toBe(300);

    });

    test("RR should be zero for empty results", () => {

        expect(
            calculateRR([], relevant)
        ).toBe(0);

    });

    test("Hit@5 should be zero for empty results", () => {

        expect(
            calculateHitAtK([], relevant, 5)
        ).toBe(0);

    });

    test("Recall should be zero without relevant chunks", () => {

        expect(
            calculateRecallAtK(retrieved, [], 5)
        ).toBe(0);

    });

    test("Average should handle empty arrays", () => {

        expect(
            calculateAverage([])
        ).toBe(0);

    });

    test("P95 should handle empty arrays", () => {

        expect(
            calculateP95([])
        ).toBe(0);

    });

});     
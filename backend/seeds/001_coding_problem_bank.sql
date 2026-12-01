BEGIN;

INSERT INTO coding_problems (
    slug,
    title,
    description,
    constraints,
    topic,
    difficulty,
    supported_languages,
    starter_code,
    time_complexity_guidance,
    space_complexity_guidance,
    is_active,
    version
)
VALUES
(
    'pair-sum-indices',
    'Pair Sum Indices',
    'Given an integer array and a target, print the zero-based indices of the lexicographically smallest pair of distinct elements whose values sum to the target. Print -1 -1 if no pair exists.',
    ARRAY['2 <= n <= 100000', '-1000000000 <= each value and target <= 1000000000'],
    'arrays',
    'introductory',
    ARRAY['cpp', 'java', 'python'],
    '{"cpp":"#include <iostream>\n#include <vector>\nusing namespace std;\nint main() { /* Read n, target, then n integers; print the required pair. */ }","java":"import java.util.*;\npublic class Main { public static void main(String[] args) { /* Read input and print the required pair. */ } }","python":"def solve():\n    # Read input and print the required pair.\n    pass\n\nif __name__ == ''__main__'':\n    solve()"}'::JSONB,
    'O(n) expected with a value-to-indices map; O(n^2) is acceptable only for small inputs.',
    'O(n) for a lookup map; O(1) additional space is possible with a different strategy.',
    TRUE,
    1
),
(
    'first-occurrence-search',
    'First Occurrence Search',
    'Given a sorted, non-decreasing integer array and a target, print the zero-based index of its first occurrence. Print -1 when the target is absent.',
    ARRAY['0 <= n <= 200000', 'The input array is sorted in non-decreasing order', '-1000000000 <= each value and target <= 1000000000'],
    'binary_search',
    'intermediate',
    ARRAY['cpp', 'java', 'python'],
    '{"cpp":"#include <iostream>\n#include <vector>\nusing namespace std;\nint main() { /* Read n, target, then n sorted integers; print the first index or -1. */ }","java":"import java.util.*;\npublic class Main { public static void main(String[] args) { /* Read input and print the first index or -1. */ } }","python":"def solve():\n    # Read input and print the first index or -1.\n    pass\n\nif __name__ == ''__main__'':\n    solve()"}'::JSONB,
    'O(log n) using a lower-bound style binary search.',
    'O(1) additional space with an iterative search.',
    TRUE,
    1
),
(
    'shortest-grid-route',
    'Shortest Grid Route',
    'Given a rectangular grid containing one S, one E, open cells (.) and blocked cells (#), print the fewest four-directional moves from S to E. Print -1 if E is unreachable.',
    ARRAY['1 <= rows, columns <= 500', 'The grid contains exactly one S and one E', 'Moves are allowed only up, down, left, and right'],
    'graphs',
    'advanced',
    ARRAY['cpp', 'java', 'python'],
    '{"cpp":"#include <iostream>\n#include <string>\n#include <vector>\nusing namespace std;\nint main() { /* Read the grid and print the shortest route length or -1. */ }","java":"import java.util.*;\npublic class Main { public static void main(String[] args) { /* Read the grid and print the shortest route length or -1. */ } }","python":"from collections import deque\n\ndef solve():\n    # Read the grid and print the shortest route length or -1.\n    pass\n\nif __name__ == ''__main__'':\n    solve()"}'::JSONB,
    'O(rows * columns) with breadth-first search.',
    'O(rows * columns) for the visited set and queue.',
    TRUE,
    1
)
ON CONFLICT (slug, version) DO UPDATE SET
    title = EXCLUDED.title,
    description = EXCLUDED.description,
    constraints = EXCLUDED.constraints,
    topic = EXCLUDED.topic,
    difficulty = EXCLUDED.difficulty,
    supported_languages = EXCLUDED.supported_languages,
    starter_code = EXCLUDED.starter_code,
    time_complexity_guidance = EXCLUDED.time_complexity_guidance,
    space_complexity_guidance = EXCLUDED.space_complexity_guidance,
    is_active = EXCLUDED.is_active,
    updated_at = CASE
        WHEN ROW(
            coding_problems.title,
            coding_problems.description,
            coding_problems.constraints,
            coding_problems.topic,
            coding_problems.difficulty,
            coding_problems.supported_languages,
            coding_problems.starter_code,
            coding_problems.time_complexity_guidance,
            coding_problems.space_complexity_guidance,
            coding_problems.is_active
        ) IS DISTINCT FROM ROW(
            EXCLUDED.title,
            EXCLUDED.description,
            EXCLUDED.constraints,
            EXCLUDED.topic,
            EXCLUDED.difficulty,
            EXCLUDED.supported_languages,
            EXCLUDED.starter_code,
            EXCLUDED.time_complexity_guidance,
            EXCLUDED.space_complexity_guidance,
            EXCLUDED.is_active
        ) THEN NOW()
        ELSE coding_problems.updated_at
    END;

WITH test_data(slug, version, sequence_number, is_hidden, display_name, input, expected_output, points) AS (
    VALUES
        ('pair-sum-indices', 1, 1, FALSE, 'Pair in the middle', E'4 9\n2 7 11 15\n', E'0 1\n', 1),
        ('pair-sum-indices', 1, 2, FALSE, 'Repeated value', E'4 6\n3 3 2 4\n', E'0 1\n', 1),
        ('pair-sum-indices', 1, 3, TRUE, NULL, E'5 10\n1 9 5 5 0\n', E'0 1\n', 1),
        ('pair-sum-indices', 1, 4, TRUE, NULL, E'3 100\n1 2 3\n', E'-1 -1\n', 1),
        ('first-occurrence-search', 1, 1, FALSE, 'First of duplicates', E'6 4\n1 2 4 4 4 8\n', E'2\n', 1),
        ('first-occurrence-search', 1, 2, FALSE, 'Target absent', E'5 3\n1 2 4 5 8\n', E'-1\n', 1),
        ('first-occurrence-search', 1, 3, TRUE, NULL, E'0 7\n\n', E'-1\n', 1),
        ('first-occurrence-search', 1, 4, TRUE, NULL, E'7 -2\n-5 -2 -2 0 3 8 9\n', E'1\n', 1),
        ('shortest-grid-route', 1, 1, FALSE, 'Open route', E'3 4\nS...\n.##.\n...E\n', E'5\n', 1),
        ('shortest-grid-route', 1, 2, FALSE, 'Blocked route', E'3 3\nS##\n###\n##E\n', E'-1\n', 1),
        ('shortest-grid-route', 1, 3, TRUE, NULL, E'1 2\nSE\n', E'1\n', 1),
        ('shortest-grid-route', 1, 4, TRUE, NULL, E'4 5\nS...#\n###..\n...#.\n.#..E\n', E'7\n', 1)
)
INSERT INTO coding_test_cases (
    problem_id,
    sequence_number,
    is_hidden,
    display_name,
    input,
    expected_output,
    points
)
SELECT problem.id, test_data.sequence_number, test_data.is_hidden, test_data.display_name,
       test_data.input, test_data.expected_output, test_data.points
FROM test_data
JOIN coding_problems AS problem
  ON problem.slug = test_data.slug
 AND problem.version = test_data.version
ON CONFLICT (problem_id, sequence_number) DO UPDATE SET
    is_hidden = EXCLUDED.is_hidden,
    display_name = EXCLUDED.display_name,
    input = EXCLUDED.input,
    expected_output = EXCLUDED.expected_output,
    points = EXCLUDED.points,
    updated_at = CASE
        WHEN ROW(
            coding_test_cases.is_hidden,
            coding_test_cases.display_name,
            coding_test_cases.input,
            coding_test_cases.expected_output,
            coding_test_cases.points
        ) IS DISTINCT FROM ROW(
            EXCLUDED.is_hidden,
            EXCLUDED.display_name,
            EXCLUDED.input,
            EXCLUDED.expected_output,
            EXCLUDED.points
        ) THEN NOW()
        ELSE coding_test_cases.updated_at
    END;

COMMIT;

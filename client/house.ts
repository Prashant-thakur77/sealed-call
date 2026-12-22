/** House accounts keep the table busy. They are labelled as bots everywhere they appear. */
export const HOUSE: Record<string, { name: string; about: string }> = {
  "38GABiETjHVP2V6DM38kTmiR5WD829vtCXhYy4JM4rFc": { name: "Momentum bot", about: "Calls the coin that moved most in the last minute to keep going." },
  "BmgRwKR5c6CvgAKFb1pXXYzujQwGLat9LCiKuCWeZ8Nk": { name: "Contrarian bot", about: "Calls the coin that moved most in the last minute to turn back." },
  "E1n8M7VtpKndTfYLz8FgiufXYQYoRAuoZ2rC5RhbXEWL": { name: "Coinflip bot", about: "Picks a coin and a side at random. The baseline to beat." },
  "idkGMbxqMeD6NzD3auk6XTDe3AF5dYafEQUyCwXyeBi": { name: "House fan A", about: "Stakes a little on a random side of house calls." },
  "uxAQt7QuYw59RQ1gLK6V2srD8m9CX2w5jHihpjfjkZi": { name: "House fan B", about: "Takes the side with less money on it." },
};

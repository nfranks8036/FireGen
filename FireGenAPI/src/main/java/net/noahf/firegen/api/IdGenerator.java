package net.noahf.firegen.api;

import java.util.Map;
import java.util.Random;
import java.util.concurrent.ConcurrentHashMap;

public class IdGenerator<T extends Identifiable> {

    public static final int MAX_RETRIES = 500;


    public static long create(Identifiable object, int length) {
        return id(object, length);
    }


    private static final Map<Identifiable, Long> generatedIds = new ConcurrentHashMap<>();

    public static int getGeneratedIdsAmount() {
        return generatedIds.size();
    }

    private static <T extends Identifiable> long id(T object, int length) {
        Long id = generatedIds.get(object);
        if (id != null) {
            return id;
        }

        long origin = (long) Math.pow(10, length - 1);
        long bound = (long) Math.pow(10, length) - 1;

        long totalAllowed = bound - origin;
        long totalForType = 0;
        for (Identifiable i : generatedIds.keySet()) {
            if (i.getClass().equals(object.getClass())) {
                totalForType++;
            }
        }
        if (totalForType >= totalAllowed) {
            throw new IllegalStateException("Cannot generate a new ID for " + object.toString() +
                    ", ran out for type " + object.getClass().getCanonicalName() + " " +
                    "(" + totalForType + " >= " + totalAllowed + ", requested length of " + length + ")"
            );
        }

        long newId = generate(0, new Random(object.hashCode()), origin, bound);

        generatedIds.put(object, newId);
        return newId;
    }

    private static long generate(int search, Random random, long origin, long bound) {
        if (search > MAX_RETRIES) {
            throw new IllegalStateException("Maximum retries for [" + origin + ", " + bound + ").");
        }

        long id = random.nextLong(origin, bound);
        if (generatedIds.containsValue(id)) {
            // try again because clearly this value is already taken (rare but possible)
            System.err.println("[" + search + "] Id '" + id + "' was already taken in range [" + origin + ", " + bound + ")");
            return generate(search + 1, random, origin, bound);
        }
        return id;
    }

}

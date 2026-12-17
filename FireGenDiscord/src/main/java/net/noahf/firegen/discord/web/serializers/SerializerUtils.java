package net.noahf.firegen.discord.web.serializers;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.JsonSerializer;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.module.SimpleModule;
import com.google.gson.JsonElement;
import com.google.gson.JsonParser;
import net.noahf.firegen.discord.utilities.Log;
import org.reflections.Reflections;

import java.lang.reflect.Constructor;
import java.lang.reflect.Modifier;
import java.util.*;

public class SerializerUtils {

    private static final SimpleModule SIMPLE_MODULE;
    private static final ObjectMapper MAPPER;

    static {
        @SuppressWarnings("rawtypes")
        Set<Class<? extends JsonSerializer>> classes =
                new Reflections("net.noahf.firegen.discord.web.serializers")
                        .getSubTypesOf(JsonSerializer.class);

        SimpleModule simple = new SimpleModule("firegen");
        StringJoiner registered = new StringJoiner(", ");

        for (Class<?> clazz : classes) {
            // Skip abstract classes or interfaces
            if (Modifier.isAbstract(clazz.getModifiers())) {
                continue;
            }

            try {
                Constructor<?> constructor = clazz.getDeclaredConstructor();
                constructor.setAccessible(true); // Allows package-private/private no-arg constructors

                @SuppressWarnings("unchecked")
                JsonSerializer<Object> serializer = (JsonSerializer<Object>) constructor.newInstance();

                if (serializer.handledType() == null) {
                    Log.error("Serializer " + clazz.getName() + " returned null for handledType(). Extend StdSerializer<T> or override handledType().");
                    continue;
                }

                simple.addSerializer(serializer.handledType(), serializer);
                registered.add(serializer.handledType().getSimpleName());

            } catch (NoSuchMethodException e) {
                throw new IllegalArgumentException("Expected zero-parameter constructor on " + clazz.getCanonicalName(), e);
            } catch (Exception e) {
                Log.error("An error occurred while registering serializer " + clazz.getName() + ": " + e, e);
            }
        }

        SIMPLE_MODULE = simple;
        MAPPER = new ObjectMapper().registerModule(SIMPLE_MODULE);
        Log.info("Registered serializers: " + registered);
    }

    public static String toString(Object object) {
        try {
            return MAPPER.writeValueAsString(object);
        } catch (JsonProcessingException e) {
            throw new RuntimeException("Failed to serialize object to JSON", e);
        }
    }

    public static JsonElement toJson(Object object) {
        return JsonParser.parseString(toString(object));
    }


}
